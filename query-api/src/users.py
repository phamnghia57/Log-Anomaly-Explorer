"""Admin repository dung client OpenSearch da cau hinh cua ingestion."""

from datetime import datetime, timezone
import secrets

from opensearchpy.exceptions import ConflictError, NotFoundError, RequestError

from ingestion.src.storage import OpenSearchLogStore, StorageError, build_store

from . import config
from .passwords import hash_password

USER_MAPPING = {
    "dynamic": "strict",
    "properties": {
        "username": {"type": "keyword"},
        "display_name": {"type": "keyword", "index": False, "doc_values": False},
        "password_hash": {"type": "keyword", "index": False, "doc_values": False},
        "role": {"type": "keyword"},
        "created_at": {"type": "date"},
        "last_login_at": {"type": "date"},
        "enabled": {"type": "boolean"},
        "auth_version": {"type": "keyword"},
    },
}


class UserRepository:
    def __init__(self, log_store=None):
        try:
            self.log_store = log_store if log_store is not None else build_store()
        except Exception:
            raise StorageError("cannot connect to users storage") from None
        if not isinstance(self.log_store, OpenSearchLogStore):
            raise ValueError("Admin storage requires STORAGE_BACKEND=opensearch")
        self.client = self.log_store.client
        self.index = config.USERS_INDEX

    def ensure_ready(self) -> None:
        # Chi tao users, khong goi log_store.ensure_ready() de tao index log/quarantine.
        try:
            if not self.client.indices.exists(index=self.index):
                result = self.client.indices.create(index=self.index, body={
                    "settings": self.log_store._settings(), "mappings": USER_MAPPING,
                })
                if not result.get("acknowledged"):
                    raise StorageError("users index creation was not acknowledged")
            else:
                self.client.indices.put_mapping(index=self.index, body=USER_MAPPING)
        except RequestError as exc:
            # Hai seed process cung tao index: chi bo qua loi index da ton tai.
            if exc.error != "resource_already_exists_exception":
                raise StorageError("cannot prepare users index") from None
        except Exception:
            raise StorageError("cannot prepare users index") from None

    def get(self, username: str) -> dict | None:
        record = self.get_record(username)
        return record["_source"] if record else None

    def get_record(self, username: str) -> dict | None:
        try:
            result = self.client.get(index=self.index, id=username, realtime=True)
            return result if result.get("found") else None
        except NotFoundError as exc:
            if exc.error == "index_not_found_exception":
                raise StorageError("users index is missing") from None
            return None
        except Exception:
            raise StorageError("cannot read admin user") from None

    def replace_password(self, record: dict, password: str) -> str:
        """Only update the exact account revision whose password was verified."""
        version = secrets.token_urlsafe(32)
        try:
            user = record["_source"]
            self.client.index(index=self.index, id=user["username"],
                              if_seq_no=record["_seq_no"], if_primary_term=record["_primary_term"],
                              body={**user, "password_hash": hash_password(password), "auth_version": version})
        except ConflictError:
            raise
        except Exception:
            raise StorageError("cannot change password") from None
        return version

    def set_display_name(self, username: str, name: str | None) -> None:
        # A profile edit must not change auth_version or overwrite credentials.
        try:
            self.client.update(index=self.index, id=username, body={"doc": {"display_name": name}})
        except Exception:
            raise StorageError("cannot update display name") from None

    def active_usernames(self) -> list[str]:
        """Only return account names, including legacy admins without an enabled field."""
        body = {
            "_source": ["username"], "size": 100, "sort": [{"username": "asc"}],
            "query": {"bool": {"filter": [{"term": {"role": "admin"}}],
                               "must_not": [{"term": {"enabled": False}}]}},
        }
        names = []
        try:
            while True:
                result = self.client.search(index=self.index, body=body)
                if result.get("timed_out") or result.get("_shards", {}).get("failed"):
                    raise StorageError("incomplete admin list")
                hits = result["hits"]["hits"]
                names.extend(hit["_source"]["username"] for hit in hits)
                if len(hits) < body["size"]:
                    return names
                body["search_after"] = hits[-1]["sort"]
        except Exception:
            raise StorageError("cannot list active admins") from None

    def create_admin(self, username: str, password: str) -> bool:
        """Create-only theo username; False neu account da duoc process khac tao."""
        if not username or not username.strip():
            raise ValueError("Username must not be empty")
        document = {
            "username": username,
            "password_hash": hash_password(password),
            "role": "admin",
            "enabled": True,
            "auth_version": secrets.token_urlsafe(32),
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        try:
            # _create la atomic; khong dung index/upsert de tranh doi password co san.
            self.client.create(index=self.index, id=username, body=document, refresh="wait_for")
            return True
        except ConflictError:
            return False
        except Exception:
            # Khong de response/body/connection credentials lot vao log hay traceback.
            raise StorageError("cannot create admin user") from None

    def administer(self, username: str, action: str, *, value=None) -> None:
        """Change account data and epoch atomically; enabling cannot restore old tokens."""
        changes = {"auth_version": secrets.token_urlsafe(32)}
        if action in {"enable", "disable"}:
            changes["enabled"] = action == "enable"
        elif action == "set-role":
            if value not in {"admin", "viewer"}:
                raise ValueError("Role must be admin or viewer")
            changes["role"] = value
        elif action == "set-password":
            if not isinstance(value, str) or not value:
                raise ValueError("Password must not be empty")
            changes["password_hash"] = hash_password(value)
        elif action != "revoke-all":
            raise ValueError("Unknown account action")
        try:
            self.client.update(index=self.index, id=username, body={"doc": changes}, refresh="wait_for")
        except Exception:
            raise StorageError("cannot update admin user") from None

    def close(self) -> None:
        try:
            self.client.close()
        except Exception:
            raise StorageError("cannot close users storage") from None
