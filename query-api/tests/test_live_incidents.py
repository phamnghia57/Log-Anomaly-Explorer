import json
import os
import secrets
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from importlib import import_module
from threading import Barrier
from time import perf_counter
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from opensearchpy import OpenSearch

from clustering.evaluation import export_incidents
from clustering.evaluation.precision_recall import evaluate
from clustering.src import incidents
from clustering.src.clustering import make_cluster_id
from clustering.src.storage import OpenSearchStore
from ingestion.src.storage import OpenSearchLogStore

live_auth_stack = import_module("query-api.tests.live_auth_stack").live_auth_stack
limits = import_module("query-api.src.login_limits")

pytestmark = pytest.mark.skipif(not os.environ.get("AUTH_TEST_OPENSEARCH_URL"),
                                reason="Requires a disposable OpenSearch cluster")


@pytest.fixture()
def stack():
    password, secret = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
    with live_auth_stack(os.environ["AUTH_TEST_OPENSEARCH_URL"], "test-admin", password, secret) as service:
        with TestClient(service.app) as client:
            response = client.post("/auth/login", headers={"X-CSRF-Protection": "1"},
                                   json={"username": "test-admin", "password": password})
            assert response.status_code == 200
            auth = {"Authorization": "Bearer " + response.json()["token"]}
            yield client, service.app.state, auth


def test_incident_lifecycle_with_legacy_history_and_export(stack, monkeypatch, tmp_path):
    client, state, auth = stack
    base = datetime.now(timezone.utc).replace(microsecond=0)

    class Clock(datetime):
        current = base

        @classmethod
        def now(cls, tz=None):
            return cls.current.astimezone(tz) if tz else cls.current.replace(tzinfo=None)

    monkeypatch.setattr(incidents, "datetime", Clock)
    store = state.cluster_store
    signature = "order <NUM> failed"
    cluster_id = make_cluster_id("auth-test", signature)
    original = {**store.get_cluster("auth-test-cluster"), "cluster_id": cluster_id, "signature": signature}
    store.write_cluster(original)
    path = f"/clusters/{cluster_id}"
    first = client.get(path, headers=auth).json()["incident"]
    assert first["status"] == "open"
    triage = "/clusters/triage"
    assert client.get(triage).status_code == 401

    def listed(mode="needs_attention"):
        response = client.get(triage, headers=auth, params={"mode": mode})
        assert response.status_code == 200, response.text
        return {row["cluster_id"]: row for row in response.json()["clusters"]}

    assert listed()[cluster_id]["handling"]["episode_id"] == first["episode_id"]
    ack = {"episode_id": first["episode_id"], "action": "acknowledge"}
    assert client.patch(path, json=ack).status_code == 401
    assert client.patch("/clusters/missing", headers=auth, json=ack).status_code == 404
    acknowledged = client.patch(path, headers=auth, json=ack)
    assert acknowledged.json()["acknowledged_by"] == "test-admin"
    assert listed()[cluster_id]["handling"]["status"] == "acknowledged"
    assert client.patch(path, headers=auth, json=ack).json() == acknowledged.json()

    def resolution(incident, note, disposition="confirmed_incident"):
        return {"episode_id": incident["episode_id"], "action": "resolve", "note": note,
                "disposition": disposition, "window_from": incident["window_from"],
                "window_to": incident["window_to"]}

    invalid = resolution(first, "A real incident")
    invalid["window_to"] = invalid["window_from"]
    assert client.patch(path, headers=auth, json=invalid).status_code == 422

    barrier = Barrier(2)

    def resolve_concurrently(note):
        barrier.wait()
        return client.patch(path, headers=auth, json=resolution(first, note))

    with ThreadPoolExecutor(max_workers=2) as executor:
        outcomes = list(executor.map(resolve_concurrently, ("Network fault", "Competing note")))
    assert sorted(outcome.status_code for outcome in outcomes) == [200, 409]
    closed = next(outcome.json() for outcome in outcomes if outcome.status_code == 200)
    assert closed["acknowledged_by"] == closed["resolved_by"] == "test-admin"
    assert client.patch(path, headers=auth, json=resolution(first, closed["note"])).json() == closed
    assert client.get(path, headers=auth).json()["incident"] == closed
    assert cluster_id not in listed()
    assert listed("resolved")[cluster_id]["handling"]["status"] == "resolved"

    def recur(offset):
        timestamp = (base + timedelta(seconds=offset)).isoformat()
        anomaly = {**original, "first_seen": timestamp, "last_seen": timestamp, "status": "anomalous"}
        store.write_history(anomaly, timestamp)
        store.write_cluster({**anomaly, "status": "normal"})
        return client.get(path, headers=auth).json()

    next_detail = recur(1)
    second = next_detail["incident"]
    assert next_detail["status"] == "normal"
    assert second["status"] == "open" and second["episode_id"] != first["episode_id"]
    assert listed()[cluster_id]["handling"]["episode_id"] == second["episode_id"]
    assert cluster_id not in listed("resolved")
    assert client.patch(path, headers=auth, json=ack).status_code == 409
    Clock.current += timedelta(seconds=2)
    assert client.patch(path, headers=auth, json=resolution(second, "Noise", "false_positive")).status_code == 200
    third = recur(3)["incident"]
    Clock.current += timedelta(seconds=2)
    assert client.patch(path, headers=auth, json=resolution(third, "Recurring incident")).status_code == 200

    chart = client.get(f"{path}/history", headers=auth).json()
    assert len(chart["points"]) == 2
    assert set(chart["points"][0]) == {"cluster_id", "status", "recorded_at", "score"}
    output = tmp_path / "labels.json"
    monkeypatch.setenv("CLUSTER_INDEX", store.clusters)
    monkeypatch.setattr(export_incidents, "OpenSearchStore", lambda: OpenSearchStore(
        OpenSearchLogStore(OpenSearch(os.environ["AUTH_TEST_OPENSEARCH_URL"], timeout=10, max_retries=0)),
    ))
    monkeypatch.setattr(sys, "argv", [
        "export_incidents", "--from", (base - timedelta(days=1)).isoformat(),
        "--to", (base + timedelta(days=1)).isoformat(), "--output", str(output),
    ])
    export_incidents.main()
    labels = json.loads(output.read_text(encoding="utf-8"))["incidents"]
    assert [label["incident_id"] for label in labels] == [first["episode_id"], third["episode_id"]]
    assert evaluate([original], output)["true_positive"] == 1


def test_triage_pages_and_counts_opensearch_calls(stack):
    client, state, auth = stack
    store = state.cluster_store
    template = store.get_cluster("auth-test-cluster")
    documents = []
    for index in range(300):
        cluster_id = f"triage-{index:03}"
        cluster = {**template, "cluster_id": cluster_id, "log_ids": [f"log-{n}" for n in range(40)],
                   "status": "normal" if index % 2 else "alerted"}
        documents.extend([{"index": {"_id": cluster_id}}, cluster])
    assert not store.client.bulk(index=store.clusters, body=documents, refresh=True)["errors"]

    durations = []
    with (patch.object(store.client, "search", wraps=store.client.search) as search,
          patch.object(store.client, "msearch", wraps=store.client.msearch) as msearch):
        for offset in (0, 25, 125):
            start = perf_counter()
            response = client.get("/clusters/triage", headers=auth, params={"offset": offset})
            durations.append(round((perf_counter() - start) * 1000, 1))
            assert response.status_code == 200, response.text
            body = response.json()
            assert body["total"] == 151
            assert len(body["clusters"]) == 25
            assert body["clusters"][-1]["cluster_id"] == f"triage-{(offset + 23) * 2:03}"
        assert search.call_count == 24  # 4 cluster reads + 4 episode reads per page request
        assert msearch.call_count == 12  # one history request per batch, not per cluster
    print(f"Triage 301 clusters, 25 rows/page: {durations} ms; 8 search + 4 msearch per request")


def test_episode_history_reads_only_selected_evidence(stack, monkeypatch):
    client, state, auth = stack
    base = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(minutes=10)

    class Clock(datetime):
        current = base

        @classmethod
        def now(cls, tz=None):
            return cls.current.astimezone(tz) if tz else cls.current.replace(tzinfo=None)

    monkeypatch.setattr(incidents, "datetime", Clock)
    evidence_api = import_module("query-api.src.incident_evidence")
    monkeypatch.setattr(evidence_api.config, "JAEGER_QUERY_URL", "")
    clusters = state.cluster_store
    original = clusters.get_cluster("auth-test-cluster")
    cluster_id = "episode-evidence"
    path = f"/clusters/{cluster_id}"

    def seed(label, seconds):
        timestamp = (base + timedelta(seconds=seconds)).isoformat()
        trace_id = label * 32
        log = {"timestamp": timestamp, "trace_id": trace_id, "span_id": label * 16,
               "level": "ERROR", "message": label, "service": original["service"]}
        if label != "c":
            state.store.write_log(label, log)
        row = {**original, "cluster_id": cluster_id, "first_seen": timestamp, "last_seen": timestamp,
               "log_ids": [label], "trace_ids": [trace_id]}
        clusters.write_cycle([row], timestamp, evidence_by_id={
            label: {"log_id": label, "trace_id": trace_id, "timestamp": timestamp},
        })
        return client.get(path, headers=auth).json()["incident"]

    def close(episode, note, label="confirmed_incident"):
        return client.patch(path, headers=auth, json={
            "action": "resolve", "episode_id": episode["episode_id"], "note": note, "disposition": label,
            "window_from": episode["window_from"], "window_to": (base + timedelta(minutes=5)).isoformat(),
        })

    first = seed("a", -60)
    ack = {"action": "acknowledge", "episode_id": first["episode_id"]}
    assert client.patch(path, headers=auth, json=ack).status_code == 200
    closed = close(first, "first conclusion").json()
    assert closed["detected_at"] == first["detected_at"]
    second = seed("b", 30)
    Clock.current += timedelta(minutes=1)
    assert close(second, "second conclusion", "false_positive").status_code == 200
    third = seed("c", 90)

    assert client.get(f"{path}/episodes").status_code == 401
    page = client.get(f"{path}/episodes", headers=auth, params={"limit": 1}).json()
    assert page["current"]["episode_id"] == third["episode_id"]
    assert page["history"][0]["note"] == "second conclusion"
    earlier = client.get(f"{path}/episodes", headers=auth, params={"before": page["next_before"]}).json()
    assert earlier["history"][0] == closed
    assert earlier["next_before"] is None
    assert closed["acknowledged_by"] == closed["resolved_by"] == "test-admin"
    assert client.patch(path, headers=auth, json=ack).status_code == 409

    for episode, label in ((first, "a"), (second, "b"), (third, "c")):
        url = f'{path}/episodes/{episode["episode_id"]}/evidence'
        body = client.get(url, headers=auth).json()
        assert [log["log_id"] for log in body["logs"]] == ([] if label == "c" else [label])
        assert body["missing_logs"] == int(label == "c")
        assert body["traces"] == [{"trace_id": label * 32, "status": "unconfigured"}]
        foreign = f'/clusters/auth-test-cluster/episodes/{episode["episode_id"]}/evidence'
        assert client.get(foreign, headers=auth).status_code == 404


def test_shared_login_limit_and_heartbeat_with_opensearch(stack, monkeypatch):
    client, state, _ = stack
    monkeypatch.setattr(limits.config, "AUTH_LOGIN_MAX_ATTEMPTS", 2)
    replicas = [limits.LoginLimiter(state.store) for _ in range(2)]
    barrier = Barrier(2)

    def reserve(instance):
        barrier.wait()
        return instance.reserve("another-user")

    with ThreadPoolExecutor(max_workers=2) as executor:
        reservations = list(executor.map(reserve, replicas))
    assert reservations[0] == reservations[1]
    with pytest.raises(limits.LoginLimited):
        replicas[0].reserve("another-user")
    replicas[1].reset(reservations[1])
    assert replicas[0].reserve("another-user") != reservations[0]

    path = "/clustering/health"
    assert client.get(path).json()["reason"] == "missing"
    store = state.cluster_store
    now = datetime.now(timezone.utc)
    store.write_heartbeat(now.isoformat())
    assert client.get(path).status_code == 200
    store.write_heartbeat((now - timedelta(days=1)).isoformat())
    stale = client.get(path)
    assert stale.status_code == 503
    assert stale.json()["reason"] == "stale"


def test_assistant_scopes_upgrade_strict_mapping_and_expire_independently(stack, monkeypatch):
    _, state, _ = stack
    storage = import_module("query-api.src.assistant.storage")
    index = f"{state.cluster_store.clusters}-assistant"
    monkeypatch.setattr(storage.config, "CONVERSATIONS_INDEX", index)
    repo = storage.ConversationRepository(state.store)
    cluster_id = "auth-test-cluster"
    date = "2026-01-01T00:00:00Z"
    fields = {k: v for k, v in storage.CONVERSATION_MAPPING["properties"].items() if k != "episode_id"}
    legacy = {"cluster_id": cluster_id, "created_at": date, "updated_at": date, "messages": [{"content": "legacy"}]}
    try:
        repo.client.indices.create(index=index, body={
            "settings": {"number_of_shards": 1, "number_of_replicas": 0},
            "mappings": {"dynamic": "strict", "properties": fields},
        })
        repo.client.index(index=index, id=cluster_id, body=legacy, refresh=True)
        repo.ensure_ready()
        assert repo.get(cluster_id) == legacy

        first, second = f"{cluster_id}:1", f"{cluster_id}:2"
        barrier = Barrier(2)

        def complete(content):
            barrier.wait()
            return repo.append_turn(cluster_id, [{"content": content}], episode_id=first)

        with ThreadPoolExecutor(max_workers=2) as executor:
            saved = list(executor.map(complete, ["first A", "first B"]))
        assert {len(result["messages"]) for result in saved} == {1, 2}
        assert {m["content"] for m in repo.get(cluster_id, episode_id=first)["messages"]} == {"first A", "first B"}
        assert repo.get(cluster_id, episode_id=second) is None
        repo.append_turn(cluster_id, [{"content": "second"}], episode_id=second)
        repo.client.indices.refresh(index=index)
        assert repo.delete_older_than("2026-02-01T00:00:00Z") == 1
        assert repo.get(cluster_id) is None
        assert repo.get(cluster_id, episode_id=second)["messages"] == [{"content": "second"}]
        first_doc = repo.get(cluster_id, episode_id=first)
        repo.client.index(index=index, id=f"episode:{first}", body={**first_doc, "updated_at": date}, refresh=True)
        assert repo.delete_older_than("2026-02-01T00:00:00Z") == 1
        assert repo.get(cluster_id, episode_id=first) is None
        assert repo.get(cluster_id, episode_id=second) is not None
    finally:
        repo.client.indices.delete(index=index, ignore=[404])


def test_pending_notifications_follow_the_assignee_with_real_search(stack):
    client, state, auth = stack
    path = "/clusters/auth-test-cluster"
    inbox = "/clusters/triage/notifications"
    password = secrets.token_urlsafe(32)
    state.user_repository.create_admin("second-admin", password)
    login = client.post("/auth/login", headers={"X-CSRF-Protection": "1"},
                        json={"username": "second-admin", "password": password})
    other = {"Authorization": "Bearer " + login.json()["token"]}
    episode_id = client.get(path, headers=auth).json()["incident"]["episode_id"]

    def change(headers, revision, action, **values):
        result = client.patch(path, headers=headers, json={
            "episode_id": episode_id, "expected_revision": revision, "action": action, **values,
        })
        assert result.status_code == 200, result.text

    empty = {"total": 0, "items": []}
    assert client.get(inbox, headers=auth).json() == empty
    change(auth, 0, "assign", assigned_to="second-admin")
    assert client.get(inbox, headers=auth).json() == empty
    item = client.get(inbox, headers=other).json()["items"][0]
    assert item["episode_id"] == episode_id and item["assigned_by"] == "test-admin"
    change(other, 1, "reassign", assigned_to="test-admin", reason="handover")
    assert client.get(inbox, headers=other).json() == empty
    assert client.get(inbox, headers=auth).json()["items"][0]["revision"] == 2
    change(auth, 2, "acknowledge")
    assert client.get(inbox, headers=auth).json() == empty
    change(auth, 3, "reassign", assigned_to="second-admin", reason="new shift")
    assert client.get(inbox, headers=other).json()["total"] == 1
    change(auth, 4, "unassign", reason="released")
    assert client.get(inbox, headers=other).json() == empty
