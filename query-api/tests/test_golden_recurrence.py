import importlib
import json
from pathlib import Path

import httpx
import pytest


@pytest.fixture
def runner(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).parent / "golden"))
    benchmark = importlib.import_module("run_assistant_recurrence")
    for name, value in zip(("BASE_URL", "OPENSEARCH_URL", "CONVERSATIONS_INDEX"), benchmark.FIXTURE_TARGET):
        monkeypatch.setattr(benchmark.golden, name, value)
    return benchmark


@pytest.fixture
def manifest():
    cluster_id = "0123456789abcdef"
    return {
        "cluster_id": cluster_id, "service": "recurrence-demo-12345678",
        "episode_id": f"{cluster_id}:2", "old_episode_id": f"{cluster_id}:1",
        "old_trace_id": "a" * 32, "trace_id": "b" * 32, "trace_missing": "c" * 32,
        "expected_stack": "TimeoutError: checkout upstream exceeded its deadline",
        "old_chat": "Cached HTTP 502 conclusion", "evidence": {"missing_logs": 1},
    }


def mock_fixture(request, fixture, *, evidence=None):
    path = request.url.path
    if path.endswith("/episodes"):
        return httpx.Response(200, json={
            "current": {"episode_id": fixture["episode_id"], "status": "open"},
            "history": [{"episode_id": fixture["old_episode_id"], "status": "resolved"}],
        })
    if path.endswith("/evidence"):
        return httpx.Response(200, json=fixture["evidence"] if evidence is None else evidence)
    if path.endswith("/conversation"):
        assert request.url.params.get("episode_id") in (None, fixture["old_episode_id"])
        return httpx.Response(200, json={"messages": [{"role": "assistant", "content": fixture["old_chat"]}]})
    pytest.fail(f"Unexpected request: {request.method} {path}")


@pytest.mark.parametrize("field,value", [("old_episode_id", "other:1"), ("service", "production"),
                                        ("trace_id", "a" * 32)])
def test_binding_rejects_wrong_scope(runner, manifest, field, value):
    with pytest.raises(ValueError):
        runner.bind_questions({**manifest, field: value})


def test_recurrence_does_not_reset_non_demo_storage(runner, manifest, monkeypatch):
    monkeypatch.setattr(runner.golden, "CONVERSATIONS_INDEX", "assistant-conversations")
    with httpx.Client(transport=httpx.MockTransport(lambda request: pytest.fail("Unexpected request"))) as client:
        with pytest.raises(ValueError, match="Docker Compose"):
            runner.run(client, manifest, token="test", delay=0)


def test_recurrence_does_not_start_after_evidence_changes(runner, manifest):
    def handler(request):
        assert request.method == "GET"
        return mock_fixture(request, manifest, evidence={"missing_logs": 2})

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        with pytest.raises(ValueError, match="Bằng chứng"):
            runner.run(client, manifest, token="test", delay=0)


def test_recurrence_routes_all_questions_to_second_episode(runner, manifest):
    reset_ids, questions = [], []

    def handler(request):
        if request.method == "DELETE":
            reset_ids.append(request.url.path.rsplit("/", 1)[-1])
            return httpx.Response(404)
        if request.method == "POST":
            assert request.headers["Authorization"] == "Bearer test"
            assert dict(request.url.params) == {"episode_id": manifest["episode_id"]}
            body = json.loads(request.content)
            assert set(body) == {"message"}
            questions.append(body["message"])
            return httpx.Response(200, json={"episode_id": manifest["episode_id"],
                                             "messages": [{"role": "assistant", "content": "HTTP 504"}]})
        return mock_fixture(request, manifest)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        rows = runner.run(client, manifest, token="test", delay=0)
    assert len(rows) == len(questions) == 6
    assert reset_ids == [f"episode:{manifest['episode_id']}"] * 6
    assert all(row["episode_id"] == manifest["episode_id"] and not row["error"] for row in rows)
    assert manifest["old_trace_id"] in questions[3]
    assert manifest["trace_missing"] in questions[5]
    assert all(row["expected"] not in body for row, body in zip(rows, questions))


def test_recurrence_records_wrong_episode_response_and_continues(runner, manifest):
    count = 0

    def handler(request):
        nonlocal count
        if request.method == "DELETE":
            return httpx.Response(200)
        if request.method == "POST":
            count += 1
            returned_episode = manifest["old_episode_id"] if count == 1 else manifest["episode_id"]
            return httpx.Response(200, json={"episode_id": returned_episode,
                                             "messages": [{"role": "assistant", "content": "response"}]})
        return mock_fixture(request, manifest)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        rows = runner.run(client, manifest, token="test", delay=0)
    assert "unexpected episode_id" in rows[0]["error"]
    assert rows[0]["answer"] == ""
    assert all(not row["error"] for row in rows[1:])
