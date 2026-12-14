"""Test cho ConversationRepository (query-api/src/assistant/storage.py) -
dung FakeClient gia, cung kieu voi
ingestion/tests/test_ingestion.py::FakeClient va
clustering/tests/test_storage_history.py.
"""
from __future__ import annotations

import importlib
from copy import deepcopy

import pytest

conversation_storage = importlib.import_module("query-api.src.assistant.storage")
ingestion_storage = importlib.import_module("ingestion.src.storage")


class FakeIndices:
    def __init__(self):
        self.created = {}

    def exists(self, index):
        return index in self.created

    def create(self, index, body):
        self.created[index] = deepcopy(body)

    def put_mapping(self, index, body):
        self.created[index]["mappings"]["properties"].update(body["properties"])


class FakeClient:
    def __init__(self):
        self.indices = FakeIndices()
        self.docs: dict[str, dict] = {}
        self.versions: dict[str, int] = {}
        self.calls = []

    def index(self, *, index, id, body, if_seq_no=None, **_kw):
        if if_seq_no is not None and if_seq_no != self.versions[id]:
            raise conversation_storage.ConflictError(409, "version conflict")
        self.calls.append(("index", {"index": index, "id": id, "body": body}))
        self.docs[id] = body
        self.versions[id] = self.versions.get(id, 0) + 1

    def create(self, *, index, id, body, **kw):
        if id in self.docs:
            raise conversation_storage.ConflictError(409, "version conflict")
        self.index(index=index, id=id, body=body, **kw)

    def get(self, *, index, id, **_kw):
        self.calls.append(("get", {"index": index, "id": id}))
        if id in self.docs:
            return {"found": True, "_source": self.docs[id], "_seq_no": self.versions[id], "_primary_term": 1}
        return {"found": False}


@pytest.fixture()
def repo():
    client = FakeClient()
    log_store = ingestion_storage.OpenSearchLogStore(client)
    repository = conversation_storage.ConversationRepository(log_store)
    repository.ensure_ready()
    return repository, client


def test_ensure_ready_tao_index_voi_mapping_strict(repo):
    _repository, client = repo
    assert "assistant-conversations" in client.indices.created
    mapping = client.indices.created["assistant-conversations"]["mappings"]
    assert mapping["dynamic"] == "strict"
    assert mapping["properties"]["cluster_id"]["type"] == "keyword"
    assert mapping["properties"]["messages"] == {"type": "object", "dynamic": False}


def test_save_khong_cho_refresh(repo):
    """refresh="wait_for" ton ~1s moi lan luu ma khong duoc gi: `get()` theo _id
    la realtime trong OpenSearch va khong cho nao SEARCH index nay."""
    repository, client = repo
    seen = {}
    original = client.index
    client.index = lambda **kw: (seen.update(kw), original(**kw))[1]

    repository.append_turn("c1", [])

    assert "refresh" not in seen


def test_get_chua_co_conversation_tra_none(repo):
    repository, _client = repo
    assert repository.get("khong-ton-tai") is None


def test_save_roi_get_lai_dung_du_lieu(repo):
    repository, client = repo
    messages = [{"role": "user", "content": "hi", "created_at": "2026-10-29T00:00:00+00:00"}]

    saved = repository.append_turn("c1", messages)

    assert saved["cluster_id"] == "c1"
    assert saved["messages"] == messages
    assert saved["created_at"] == saved["updated_at"]  # lan dau: created == updated
    assert client.docs["c1"] == saved  # upsert dung _id = cluster_id

    fetched = repository.get("c1")
    assert fetched == saved


def test_save_lan_2_giu_nguyen_created_at_ban_dau(repo):
    repository, _client = repo
    first = repository.append_turn("c1", [])
    second = repository.append_turn("c1", [{"role": "user", "content": "more", "created_at": "x"}])

    assert second["created_at"] == first["created_at"]
    assert second["updated_at"] >= first["updated_at"]


def test_ensure_ready_goi_lai_khong_nem_loi(repo):
    repository, client = repo
    # Index da ton tai tu fixture (ensure_ready da chay 1 lan) - indices.exists()
    # tra True nen lan nay bo qua create() hoan toan (idempotent).
    repository.ensure_ready()
    assert "assistant-conversations" in client.indices.created


def test_mapping_update_leaves_legacy_conversation_and_separates_episodes(repo):
    repository, client = repo
    fields = client.indices.created[repository.index]["mappings"]["properties"].copy()
    fields.pop("episode_id")
    client.indices.created[repository.index]["mappings"]["properties"] = fields
    legacy = repository.append_turn("c1", [{"content": "legacy"}])
    repository.ensure_ready()
    assert fields["episode_id"] == {"type": "keyword"}
    for episode_id in ("c1:1", "c1:2"):
        scoped = repository.append_turn("c1", [{"content": episode_id}], episode_id=episode_id)
        assert scoped["episode_id"] == episode_id
        assert repository.get("c1", episode_id=episode_id)["messages"] == [{"content": episode_id}]
    assert repository.get("c1") == legacy


def test_concurrent_complete_turn_is_preserved_when_append_retries(repo):
    repository, client = repo
    repository.append_turn("c1", [{"content": "first"}], episode_id="c1:1")
    index = client.index

    def race(**kw):
        client.index = index
        repository.append_turn("c1", [{"content": "concurrent"}], episode_id="c1:1")
        return index(**kw)

    client.index = race
    saved = repository.append_turn("c1", [{"content": "last"}], episode_id="c1:1")
    assert [entry["content"] for entry in saved["messages"]] == ["first", "concurrent", "last"]


def test_ensure_ready_bo_qua_loi_index_da_ton_tai_tu_worker_khac(repo):
    """Race giua 2 worker cung tao index: client.create() nem loi du
    indices.exists() vua tra False (worker kia tao xong truoc). Phai bo qua
    loi nay, khong duoc nem StorageError."""
    repository, client = repo

    def boom(*, index, body):
        raise RuntimeError("resource_already_exists_exception: index da ton tai")

    client.indices.exists = lambda index: False
    client.indices.create = boom

    repository.ensure_ready()  # khong duoc nem loi


# --------------------------------------------------------------------------- retention

assistant_retention = importlib.import_module("query-api.src.assistant.retention")
assistant_config = importlib.import_module("query-api.src.assistant.config")


def test_delete_older_than_xoa_theo_updated_at(repo):
    repository, client = repo
    client.delete_by_query = lambda **kw: client.calls.append(("dbq", kw)) or {"deleted": 3}

    assert repository.delete_older_than("2026-10-01T00:00:00+00:00") == 3

    _name, call = client.calls[-1]
    assert call["index"] == "assistant-conversations"
    # Moc la `updated_at` (lan hoi gan nhat), KHONG phai created_at: hoi thoai
    # van dang duoc dung tiep thi khong bi xoa du tao tu lau.
    assert call["body"]["query"]["range"]["updated_at"]["lt"] == "2026-10-01T00:00:00+00:00"
    assert call["conflicts"] == "proceed"


def test_delete_older_than_boc_loi_client_thanh_storage_error(repo):
    repository, client = repo

    def boom(**_kw):
        raise RuntimeError("opensearch offline")

    client.delete_by_query = boom
    with pytest.raises(ingestion_storage.StorageError, match="delete_older_than failed"):
        repository.delete_older_than("2026-10-01T00:00:00+00:00")


def test_run_retention_tinh_cutoff_tu_so_ngay_cau_hinh(monkeypatch):
    captured = {}

    class FakeRepo:
        def delete_older_than(self, cutoff_iso):
            captured["cutoff"] = cutoff_iso
            return 2

    monkeypatch.setattr(assistant_config, "CONVERSATIONS_RETENTION_DAYS", 7)
    assert assistant_retention.run_retention(FakeRepo()) == 2

    from datetime import datetime, timedelta, timezone
    expected = datetime.now(timezone.utc) - timedelta(days=7)
    actual = datetime.fromisoformat(captured["cutoff"])
    assert abs((actual - expected).total_seconds()) < 60


def test_start_scheduler_interval_0_thi_khong_chay(monkeypatch):
    """0 = tat vong lap nen (dung cron ben ngoai), giong RETENTION_INTERVAL_SECONDS."""
    monkeypatch.setattr(assistant_config, "CONVERSATIONS_RETENTION_INTERVAL_SECONDS", 0)
    assert assistant_retention.start_scheduler(object()) is None


def test_start_scheduler_tra_ve_event_de_dung_duoc(monkeypatch):
    monkeypatch.setattr(assistant_config, "CONVERSATIONS_RETENTION_INTERVAL_SECONDS", 3600)

    class FakeRepo:
        def delete_older_than(self, _cutoff):
            return 0

    stop = assistant_retention.start_scheduler(FakeRepo())
    try:
        assert stop is not None
    finally:
        stop.set()  # khong de thread nen song sot qua test
