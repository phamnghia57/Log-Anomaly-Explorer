"""Unit tests cho compaction tool cu, async SSE cancel, rate limit va feedback Langfuse."""

from __future__ import annotations

import asyncio
import importlib
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

main = importlib.import_module("query-api.src.main")
assistant_config = importlib.import_module("query-api.src.assistant.config")
assistant_feedback = importlib.import_module("query-api.src.assistant.feedback")
assistant_history = importlib.import_module("query-api.src.assistant.history")
assistant_rate_limit = importlib.import_module("query-api.src.assistant.rate_limit")
assistant_service = importlib.import_module("query-api.src.assistant.service")

client = TestClient(main.app)


class FakeClusterStore:
    def __init__(self, records=None):
        self.records = list(records or [])

    def get_cluster(self, cluster_id):
        return next((r for r in self.records if r["cluster_id"] == cluster_id), None)


class FakeConversationRepository:
    def __init__(self):
        self.docs: dict[str | tuple[str, str], dict] = {}

    def get(self, cluster_id, *, episode_id=None):
        return self.docs.get(cluster_id if episode_id is None else (cluster_id, episode_id))

    def append_turn(self, cluster_id, messages, *, episode_id=None):
        now = datetime.now(timezone.utc).isoformat()
        current = self.get(cluster_id, episode_id=episode_id)
        doc = {
            "cluster_id": cluster_id,
            "created_at": current["created_at"] if current else now,
            "updated_at": now,
            "messages": (current["messages"] if current else []) + messages,
        }
        if episode_id is not None:
            doc["episode_id"] = episode_id
        self.docs[cluster_id if episode_id is None else (cluster_id, episode_id)] = doc
        return doc


@pytest.fixture(autouse=True)
def _reset_env(admin_auth):
    original_headers = client.headers.copy()
    client.headers.update(admin_auth)
    assistant_rate_limit.default_rate_limiter.reset()
    yield
    assistant_rate_limit.default_rate_limiter.reset()
    client.headers = original_headers


@pytest.fixture
def clusters():
    fake = FakeClusterStore(records=[{"cluster_id": "c1", "signature": "sig", "score": 5.0, "status": "alerted", "log_ids": []}])
    original = main.app.state.cluster_store
    main.app.state.cluster_store = fake
    yield fake
    main.app.state.cluster_store = original


@pytest.fixture
def conversations():
    fake = FakeConversationRepository()
    original = main.app.state.assistant_conversations
    main.app.state.assistant_conversations = fake
    yield fake
    main.app.state.assistant_conversations = original


class TestHistoryCompaction:
    def test_rut_gon_tool_cu_va_giu_nguyen_tool_luot_gan_nhat(self):
        old_content = "A" * 120
        recent_content = "B" * 120
        messages = [
            {"role": "user", "content": "cau 1"},
            {"role": "assistant", "content": None, "tool_calls": [{"id": "t1", "name": "get_trace", "arguments": "{}"}]},
            {"role": "tool", "tool_call_id": "t1", "content": old_content},
            {"role": "assistant", "content": "tra loi 1"},
            {"role": "user", "content": "cau 2"},
            {"role": "assistant", "content": None, "tool_calls": [{"id": "t2", "name": "get_trace", "arguments": "{}"}]},
            {"role": "tool", "tool_call_id": "t2", "content": recent_content},
        ]

        compacted = assistant_history.compact_old_tool_messages(messages, max_chars=20)

        assert compacted[2]["content"] == ("A" * 20) + assistant_history.TRUNCATED_TOOL_SUFFIX
        assert messages[2]["content"] == old_content  # khong mutate dict goc
        assert compacted[6]["content"] == recent_content  # giu nguyen luot gan nhat


class TestAsyncStreamCancellation:
    def test_dong_stream_azure_va_khong_yield_messages_khi_client_ngat(self, monkeypatch):
        monkeypatch.setenv("AZURE_OPENAI_API_KEY", "test-key")
        monkeypatch.setenv("AZURE_OPENAI_ENDPOINT", "https://fake.openai.azure.com/")
        closed = {"flag": False}

        class FakeAsyncStream:
            def __init__(self):
                self._chunks = [
                    SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content="Mot ", tool_calls=None))]),
                    SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content="Hai ", tool_calls=None))]),
                    SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content="Ba", tool_calls=None))]),
                ]

            def __aiter__(self):
                return self

            async def __anext__(self):
                if not self._chunks:
                    raise StopAsyncIteration
                return self._chunks.pop(0)

            async def close(self):
                closed["flag"] = True

        async def fake_create(**_kwargs):
            return FakeAsyncStream()

        fake_client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=fake_create)))
        monkeypatch.setattr(assistant_service, "AsyncOpenAI", lambda **_kw: fake_client)

        checks = {"count": 0}

        async def is_disconnected():
            checks["count"] += 1
            # Lan 1: truoc vong 1 (False), lan 2: sau chunk dau (False -> emit 'Mot '),
            # lan 3: o chunk 2 -> True -> phai huy va dong stream.
            return checks["count"] >= 3

        async def collect():
            events = []
            async for event in assistant_service.astream_chat_turn(
                cluster={"cluster_id": "c1"}, logs=[], history=[], user_message="hi",
                store=None, cluster_store=None, cluster_id="c1", is_disconnected=is_disconnected,
            ):
                events.append(event)
            return events

        events = asyncio.run(collect())
        assert closed["flag"] is True
        assert events == [{"delta": "Mot "}]
        assert all("messages" not in event for event in events)


class TestRateLimit:
    def test_vuot_gioi_han_moi_phut_tra_429_kem_retry_after(self, clusters, conversations, monkeypatch):
        monkeypatch.setenv("AZURE_OPENAI_API_KEY", "test-key")
        monkeypatch.setenv("AZURE_OPENAI_ENDPOINT", "https://fake.openai.azure.com/")
        monkeypatch.setattr(assistant_config, "ASSISTANT_RATE_LIMIT_PER_MINUTE", 1)
        monkeypatch.setattr(assistant_config, "ASSISTANT_MAX_CONCURRENT_PER_USER", 5)

        fake_resp = SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content="OK", tool_calls=None))])
        monkeypatch.setattr(
            assistant_service, "OpenAI",
            lambda **_kw: SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=lambda **_k: fake_resp))),
        )

        first = client.post("/assistant/clusters/c1/conversation/messages", json={"message": "lan 1"})
        second = client.post("/assistant/clusters/c1/conversation/messages", json={"message": "lan 2"})

        assert first.status_code == 200
        assert second.status_code == 429
        assert int(second.headers["retry-after"]) >= 1

    def test_vuot_so_luot_dong_thoi_tra_429_roi_cho_phep_sau_khi_release(self):
        limiter = assistant_rate_limit.AssistantRateLimiter(per_minute=10, max_concurrent=1)
        assert limiter.acquire("u1") == (True, None, None)
        allowed, retry_after, reason = limiter.acquire("u1")
        assert allowed is False
        assert reason == "concurrent"
        assert retry_after == 2
        limiter.release("u1")
        assert limiter.acquire("u1") == (True, None, None)


class TestFeedbackEndpoint:
    def test_gui_score_len_langfuse_cho_cluster_va_episode(self, clusters, conversations, monkeypatch):
        monkeypatch.setenv("LANGFUSE_PUBLIC_KEY", "pk-test")
        monkeypatch.setenv("LANGFUSE_SECRET_KEY", "sk-test")
        recorded_scores = []

        class FakeLangfuse:
            def create_score(self, **kwargs):
                recorded_scores.append(kwargs)

        monkeypatch.setattr(assistant_feedback.langfuse, "get_client", lambda: FakeLangfuse())
        conversations.append_turn("c1", [
            {"role": "user", "content": "hi", "created_at": "x"},
            {"role": "assistant", "content": "answer", "created_at": "x"},
        ])

        resp = client.post("/assistant/clusters/c1/feedback", json={"message_index": 1, "rating": "up"})
        assert resp.status_code == 200
        assert resp.json() == {"recorded": True, "langfuse_sent": True, "rating": "up"}
        assert recorded_scores[0]["name"] == "assistant_feedback"
        assert recorded_scores[0]["value"] == 1.0
        assert recorded_scores[0]["session_id"] == "c1"
        assert recorded_scores[0]["score_id"] == "feedback:c1:1:test-admin"

        class Episodes:
            def find_episode(self, _cluster, episode_id):
                return ({"episode_id": episode_id, "status": "open"}, True) if episode_id == "c1:2" else None

        monkeypatch.setattr(main.app.state, "incident_repository", Episodes(), raising=False)
        conversations.append_turn("c1", [
            {"role": "user", "content": "hi", "created_at": "x"},
            {"role": "assistant", "content": "ep answer", "created_at": "x"},
        ], episode_id="c1:2")
        resp_ep = client.post(
            "/assistant/clusters/c1/feedback", params={"episode_id": "c1:2"},
            json={"message_index": 1, "rating": "down", "comment": "chưa sát log"},
        )
        assert resp_ep.status_code == 200
        assert resp_ep.json()["langfuse_sent"] is True
        assert recorded_scores[1]["value"] == 0.0
        assert recorded_scores[1]["session_id"] == "episode:c1:2"
        assert recorded_scores[1]["score_id"] == "feedback:episode:c1:2:1:test-admin"

    def test_thieu_langfuse_key_van_tra_200_va_langfuse_sent_false(self, clusters, conversations, monkeypatch):
        monkeypatch.delenv("LANGFUSE_PUBLIC_KEY", raising=False)
        monkeypatch.delenv("LANGFUSE_SECRET_KEY", raising=False)
        conversations.append_turn("c1", [
            {"role": "user", "content": "hi", "created_at": "x"},
            {"role": "assistant", "content": "answer", "created_at": "x"},
        ])

        resp = client.post("/assistant/clusters/c1/feedback", json={"message_index": 1, "rating": "down"})
        assert resp.status_code == 200
        assert resp.json() == {"recorded": True, "langfuse_sent": False, "rating": "down"}

    @pytest.mark.parametrize("bad_index", [0, 99])
    def test_tu_choi_message_index_khong_phai_assistant(self, clusters, conversations, bad_index):
        conversations.append_turn("c1", [
            {"role": "user", "content": "hi", "created_at": "x"},
            {"role": "assistant", "content": "answer", "created_at": "x"},
        ])
        resp = client.post("/assistant/clusters/c1/feedback", json={"message_index": bad_index, "rating": "up"})
        assert resp.status_code == 400
