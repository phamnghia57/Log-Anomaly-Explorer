import importlib
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from clustering.src.incidents import IncidentConflict, IncidentRepository

fake_client = importlib.import_module("query-api.tests.fake_opensearch").fake_client

main = importlib.import_module("query-api.src.main")
CLUSTER = {"cluster_id": "abc", "first_seen": "2026-01-01T00:00:00Z",
           "last_seen": "2026-01-01T00:01:00Z", "status": "alerted"}


@pytest.fixture
def repo():
    store = Mock(clusters="clusters")
    store.client, _ = fake_client()
    store.client.search.return_value = {"hits": {"hits": []}}
    store.first_anomaly_after.return_value = None
    return IncidentRepository(store)


def test_handover_and_recurrence(repo):
    def apply(action, actor, **options):
        return repo.apply(CLUSTER, "abc:1", action, actor, **options)

    pending = apply("assign", "a", assignee="b", expected_revision=0)
    assert pending["status"] == "open" and pending["assigned_by"] == "a"
    with pytest.raises(IncidentConflict):
        apply("acknowledge", "a")
    accepted = apply("acknowledge", "b")
    assert accepted["assigned_by"] == "a" and accepted["acknowledged_by"] == "b"
    assert apply("acknowledge", "b") == accepted
    with pytest.raises(IncidentConflict):
        apply("reassign", "a", assignee="c", reason="stale", expected_revision=1)
    moved = apply("reassign", "a", assignee="c", reason="shift", expected_revision=2)
    assert moved["status"] == "open" and moved["acknowledged_at"] is None
    released = apply("unassign", "b", reason="off duty", expected_revision=3)
    assert released["assigned_to"] is None and released["status"] == "open"
    assert released["assignment_history"][-1] == {
        "action": "unassign", "actor": "b", "from_user": "c", "to_user": None,
        "reason": "off duty", "at": released["assignment_history"][-1]["at"],
    }
    apply("acknowledge", "c")
    closed = apply("resolve", "a", resolution={"note": "done"})
    assert closed["assigned_to"] == "c" and closed["resolved_by"] == "a"
    assert len(closed["assignment_history"]) == 5
    with pytest.raises(IncidentConflict):
        apply("unassign", "b", reason="late")
    repo.clusters.first_anomaly_after.return_value = CLUSTER
    new = repo.current(CLUSTER)
    assert new["episode_id"] == "abc:2" and new["assigned_to"] is None
    assert new["revision"] == 0 and new["assignment_history"] == []


def test_legacy_acknowledgement_preserved(repo):
    legacy = {**CLUSTER, "episode_id": "abc:1", "episode": 1, "status": "acknowledged",
              "acknowledged_by": "a", "acknowledged_at": CLUSTER["last_seen"]}
    repo.client.create(index=repo.index, id="abc:1", body=legacy)
    assert repo.current(CLUSTER)["assigned_to"] == "a"
    result = repo.apply(CLUSTER, "abc:1", "unassign", "b", reason="offline", expected_revision=0)
    assert result["assignment_history"][0]["actor"] == "a"


def test_concurrent_claims_only_one_wins(repo):
    create = repo.client.create.side_effect
    both_ready = Barrier(2)

    def synchronized(**kwargs):
        both_ready.wait(timeout=5)
        return create(**kwargs)

    repo.client.create.side_effect = synchronized

    def claim(actor):
        try:
            return repo.apply(CLUSTER, "abc:1", "acknowledge", actor, expected_revision=0)["assigned_to"]
        except IncidentConflict:
            return None

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(claim, ["a", "b"]))
    assert results.count(None) == 1
    assert repo.current(CLUSTER)["assigned_to"] in results


def test_assignment_permissions_and_preconditions(repo, admin_auth, monkeypatch):
    client = TestClient(main.app)
    repo.clusters.get_cluster.return_value = CLUSTER
    monkeypatch.setattr(main, "cluster_store", repo.clusters)
    monkeypatch.setattr(main.app.state, "incident_repository", repo, raising=False)
    users = main.app.state.user_repository
    for name in ("other", "disabled", "viewer"):
        users.client.create(index=users.index, id=name, body={
            "username": name, "role": "viewer" if name == "viewer" else "admin", "enabled": name != "disabled",
        })
    path = "/clusters/abc"
    payload = {"episode_id": "abc:1", "action": "assign", "assigned_to": "other"}
    assert client.patch(path, json=payload).status_code == 401
    client.headers.update(admin_auth)
    assert client.patch(path, json=payload).status_code == 422
    payload["expected_revision"] = 0
    for name in ("disabled", "viewer", "missing", "test-admin"):
        assert client.patch(path, json={**payload, "assigned_to": name}).status_code == 422
    assert client.patch(path, json=payload).json()["assigned_by"] == "test-admin"
    assert client.patch(path, json=payload).status_code == 409
    assert client.patch(path, json={**payload, "action": "reassign", "reason": " "}).status_code == 422
    assert client.patch(path, json={"episode_id": "abc:1", "action": "acknowledge"}).status_code == 409


def test_assignee_directory(admin_auth):
    client = TestClient(main.app)
    path = "/clusters/triage/assignees"
    assert client.get(path).status_code == 401
    search = main.app.state.user_repository.client.search
    search.return_value = {"hits": {"hits": [{"_source": {"username": "a", "secret": "hidden"}}]}}
    assert client.get(path, headers=admin_auth).json() == {"viewer": "test-admin", "usernames": ["a"]}
    body = search.call_args.kwargs["body"]
    assert body["_source"] == ["username"]
    assert body["query"]["bool"] == {"filter": [{"term": {"role": "admin"}}],
                                     "must_not": [{"term": {"enabled": False}}]}


def test_team_filters_and_counts_before_pagination(repo, admin_auth, monkeypatch):
    client = TestClient(main.app, headers=admin_auth)
    monkeypatch.setattr(main, "cluster_store", repo.clusters)
    monkeypatch.setattr(main.app.state, "incident_repository", repo, raising=False)
    rows = [{**CLUSTER, "cluster_id": str(i), "service": "api", "score": i} for i in range(6)]
    repo.clusters.iter_triage_batches.return_value = [rows[:2], rows[2:]]
    episodes = {
        "0": {"status": "acknowledged", "assigned_to": "test-admin"},
        "1": {"status": "open", "assigned_to": "test-admin", "assignment_history": ["private"]},
        "2": {"status": "open", "assigned_to": "other"},
        "3": {"status": "open"},
        "4": {"status": "resolved", "resolved_by": "other"},
    }
    repo.current_batch = Mock(return_value=episodes)

    def query(**params):
        return client.get("/clusters/triage", params=params).json()

    result = query()
    assert [row["cluster_id"] for row in result["clusters"]] == ["3", "1", "2", "0"]
    assert "assignment_history" not in result["clusters"][1]["handling"]
    page = query(work="mine", limit=1, service="api")
    assert page["mode_counts"] == {"needs_attention": 4, "resolved": 1, "all": 6}
    assert page["work_counts"] == {"all": 4, "unassigned": 1, "pending": 2, "in_progress": 1,
                                   "mine": 2, "pending_mine": 1}
    assert page["total"] == 2 and page["clusters"][0]["cluster_id"] == "1"
    assert query(work="pending_mine")["total"] == 1
    assert query(assignee="other")["clusters"][0]["cluster_id"] == "2"
    assert query(work="unassigned")["clusters"][0]["cluster_id"] == "3"
    assert query(status="normal")["mode_counts"]["all"] == 0
    assert client.get("/clusters/triage?mode=all&work=mine").status_code == 422


def test_notifications_only_query_waiting_work_for_verified_admin(repo, admin_auth, monkeypatch):
    client = TestClient(main.app)
    monkeypatch.setattr(main.app.state, "incident_repository", repo, raising=False)
    path = "/clusters/triage/notifications"
    assert client.get(path).status_code == 401
    repo.client.search.assert_not_called()
    client.headers.update(admin_auth)
    for invalid in ("limit=0", "limit=26", "offset=-1", "offset=9999&limit=2"):
        assert client.get(f"{path}?{invalid}").status_code == 422

    item = {"cluster_id": "abc", "episode_id": "abc:2", "episode": 2, "revision": 3,
            "service": "checkout", "signature": "failed", "assigned_by": "linh",
            "assigned_at": "2026-01-01T00:00:00Z"}
    repo.client.search.return_value = {"hits": {
        "total": {"value": 19},
        "hits": [{"_source": {**item, "assignment_history": ["private"], "note": "internal"}}],
    }}
    result = client.get(f"{path}?assignee=linh&limit=1&offset=8")
    assert result.status_code == 200
    assert result.headers["Cache-Control"] == "private, no-store"
    assert result.json() == {"total": 19, "items": [item]}
    repo.client.search.assert_called_once()
    query = repo.client.search.call_args.kwargs
    assert query["index"] == repo.index
    body = query["body"]
    assert set(body["_source"]) == set(item)
    assert body["from"] == 8 and body["size"] == 1 and body["track_total_hits"]
    assert body["query"]["bool"]["filter"] == [
        {"term": {"assigned_to": "test-admin"}}, {"term": {"status": "open"}},
    ]
    assert [list(field) for field in body["sort"]] == [["assigned_at"], ["episode_id"]]
    repo.clusters.iter_triage_batches.assert_not_called()
    repo.client.get.assert_not_called()


def test_notifications_distinguish_empty_from_unavailable(repo, admin_auth, monkeypatch):
    client = TestClient(main.app, headers=admin_auth)
    path = "/clusters/triage/notifications"
    monkeypatch.setattr(main.app.state, "incident_repository", None, raising=False)
    assert client.get(path).status_code == 503
    main.app.state.incident_repository = repo
    empty = {"hits": {"total": {"value": 0}, "hits": []}}
    repo.client.search.side_effect = [empty, {**empty, "timed_out": True},
                                      {**empty, "_shards": {"failed": 1}}, RuntimeError("private")]
    assert client.get(path).json() == {"total": 0, "items": []}
    for _ in range(3):
        result = client.get(path)
        assert result.status_code == 503 and "private" not in result.text
