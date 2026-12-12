"""Luu hoi thoai dieu tra voi AI Assistant, dung chung client OpenSearch da
cau hinh cua ingestion - cung cach query-api/src/users.py (PR Auth, chua
merge) lam cho index `users`.

Hội thoại cũ giữ _id = cluster_id. Hội thoại theo đợt dùng khóa riêng có
tiền tố episode: và ID đợt đã được IncidentRepository xác minh.
"""

from __future__ import annotations

from datetime import datetime, timezone

from opensearchpy.exceptions import ConflictError, NotFoundError

from ingestion.src.storage import OpenSearchLogStore, StorageError, build_store

from . import config

CONVERSATION_MAPPING = {
    "dynamic": "strict",
    "properties": {
        "cluster_id": {"type": "keyword"},
        "episode_id": {"type": "keyword"},
        "created_at": {"type": "date"},
        "updated_at": {"type": "date"},
        # object + dynamic=False: luu nguyen (khong index sub-field) - giong
        # cach `metadata` trong log-schema.json xu ly du lieu hinh dang tu
        # do. Khong can tim kiem BEN TRONG noi dung chat, chi can doc lai
        # nguyen ven theo cluster_id.
        "messages": {"type": "object", "dynamic": False},
    },
}


class ConversationRepository:
    def __init__(self, log_store=None):
        self.log_store = log_store if log_store is not None else build_store()
        if not isinstance(self.log_store, OpenSearchLogStore):
            raise ValueError("Assistant conversation storage requires STORAGE_BACKEND=opensearch")
        self.client = self.log_store.client
        self.index = config.CONVERSATIONS_INDEX

    def ensure_ready(self) -> None:
        try:
            if not self.client.indices.exists(index=self.index):
                self.client.indices.create(index=self.index, body={
                    "settings": self.log_store._settings(),
                    "mappings": CONVERSATION_MAPPING,
                })
                return
        except Exception as exc:  # noqa: BLE001
            # Race giua nhieu worker cung tao index - bo qua neu da ton tai.
            if "resource_already_exists_exception" not in str(exc):
                raise StorageError(f"cannot prepare {self.index}: {exc}") from exc
        try:
            self.client.indices.put_mapping(index=self.index, body={
                "properties": {"episode_id": CONVERSATION_MAPPING["properties"]["episode_id"]},
            })
        except Exception as exc:
            raise StorageError(f"cannot migrate {self.index}: {exc}") from exc

    @staticmethod
    def _key(cluster_id: str, episode_id: str | None) -> str:
        return cluster_id if episode_id is None else f"episode:{episode_id}"

    def _read(self, key: str) -> dict:
        try:
            return self.client.get(index=self.index, id=key, ignore=[404])
        except Exception as exc:  # noqa: BLE001
            raise StorageError(f"get conversation failed: {exc}") from exc

    def get(self, cluster_id: str, *, episode_id: str | None = None) -> dict | None:
        response = self._read(self._key(cluster_id, episode_id))
        return response["_source"] if response.get("found") else None

    def append_turn(self, cluster_id: str, messages: list[dict], *, episode_id: str | None = None) -> dict:
        """Append one complete turn, re-reading after a concurrent write or expiry."""
        key = self._key(cluster_id, episode_id)
        for _ in range(8):
            version = self._read(key)
            current = version.get("_source") if version.get("found") else None
            now = datetime.now(timezone.utc).isoformat()
            document = {
                "cluster_id": cluster_id,
                "created_at": current["created_at"] if current else now,
                "updated_at": now,
                "messages": (current["messages"] if current else []) + messages,
            }
            if episode_id is not None:
                document["episode_id"] = episode_id
            try:
                # Realtime GET sees this write without a refresh on every turn.
                if current is None:
                    self.client.create(index=self.index, id=key, body=document)
                else:
                    self.client.index(index=self.index, id=key, body=document,
                                      if_seq_no=version["_seq_no"], if_primary_term=version["_primary_term"])
                return document
            except (ConflictError, NotFoundError):
                continue
            except Exception as exc:
                raise StorageError(f"append conversation failed: {exc}") from exc
        raise StorageError("conversation changed concurrently")

    def delete_older_than(self, cutoff_iso: str) -> int:
        """Xoa hoi thoai co `updated_at` < cutoff. Tra ve so hoi thoai da xoa.

        Dung delete_by_query (KHONG tach index theo ngay nhu `logs`): index nay
        gom mot document cho moi pham vi da tung duoc hoi, khoi luong nho hon log
        thuong nhieu bac nen khong can co che drop-index cua ingestion.
        """
        try:
            response = self.client.delete_by_query(
                index=self.index,
                body={"query": {"range": {"updated_at": {"lt": cutoff_iso}}}},
                conflicts="proceed",
                refresh=True,
                wait_for_completion=True,
            )
        except Exception as exc:  # noqa: BLE001
            raise StorageError(f"delete_older_than failed: {exc}") from exc
        return int(response.get("deleted", 0))

    def close(self) -> None:
        self.client.close()
