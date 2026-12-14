"""Hai đợt demo chạy qua Ingestion, worker, Query API và Jaeger thật."""
import argparse
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from importlib import import_module
from pathlib import Path
from threading import Thread
from urllib.parse import quote
from uuid import uuid4

import httpx

QUERY = "http://query-api:8002"
SEARCH = "http://opensearch:9200"
INGESTION = "http://ingestion:8000"
JAEGER = "http://jaeger:16686/jaeger"
OUTPUT = Path("/recurrence-output")
LOG_INDEX = "recurrence-logs"
MESSAGE = "Simulated checkout failed (HTTP {code})"
STACK = {502: "ConnectionError: checkout upstream refused connection",
         504: "TimeoutError: checkout upstream exceeded its deadline"}
OLD_CHAT = "Kết luận đợt 1: upstream từ chối kết nối (HTTP 502)."


def json_response(response):
    response.raise_for_status()
    return response.json()


def write_artifact(name, payload):
    (OUTPUT / name).write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def wait_for_trace(client, trace_id):
    url = f"{JAEGER}/api/traces/{trace_id}"
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        response = client.get(url)
        if response.is_success and response.json().get("data"):
            return
        time.sleep(0.5)
    raise RuntimeError(f"Jaeger chưa có trace {trace_id}")


def send_wave(client, service, start, code, count):
    trace_id, missing_trace_id = uuid4().hex, uuid4().hex
    span_id, missing_span_id = uuid4().hex[:16], uuid4().hex[:16]
    logs = [{
        "timestamp": (start + timedelta(milliseconds=10 * index)).isoformat(),
        "level": "ERROR",
        "service": service,
        "message": MESSAGE.format(code=code),
        "stack_trace": STACK[code],
        "trace_id": missing_trace_id if code == 504 and index == count - 1 else trace_id,
        "span_id": missing_span_id if code == 504 and index == count - 1 else span_id,
    } for index in range(count)]
    # Span nằm trọn trong phạm vi bằng chứng của đợt đã chọn.
    start_ns = int(start.timestamp() * 1_000_000_000) + 1_000_000
    span = {
        "traceId": trace_id, "spanId": span_id, "name": "demo.checkout",
        "startTimeUnixNano": str(start_ns), "endTimeUnixNano": str(start_ns + 5_000_000),
        "status": {"code": 2},
        "attributes": [{"key": "http.response.status_code", "value": {"intValue": str(code)}}],
    }
    payload = {"resourceSpans": [{
        "resource": {"attributes": [{"key": "service.name", "value": {"stringValue": service}}]},
        "scopeSpans": [{"spans": [span]}],
    }]}
    json_response(client.post("http://jaeger:4318/v1/traces", json=payload))
    wait_for_trace(client, trace_id)
    result = json_response(client.post(f"{INGESTION}/ingest/batch", json=logs))
    require(result["accepted_count"] == count, "Ingestion chưa ghi đủ số log của đợt")
    index = f"{LOG_INDEX}-{start:%Y.%m.%d}"
    client.post(f"{SEARCH}/{index}/_refresh").raise_for_status()
    return {"trace_id": trace_id, "trace_missing": missing_trace_id, "index": index,
            "log_to_remove": result["log_ids"][-2]}


def run_worker(window_end):
    deliveries = []

    class Capture(BaseHTTPRequestHandler):
        def do_POST(self):
            if self.path != "/hook":
                self.send_error(404)
                return
            deliveries.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            self.send_response(204)
            self.end_headers()

        def log_message(self, *_):
            pass

    with HTTPServer(("127.0.0.1", 8099), Capture) as server:
        handler = Thread(target=server.serve_forever, daemon=True)
        handler.start()
        try:
            subprocess.run([sys.executable, "-m", "clustering.src.worker", "--window-to", window_end.isoformat()],
                           check=True, timeout=90)
        finally:
            server.shutdown()
            handler.join()
    require(len(deliveries) == 1, f"Worker ghi nhận {len(deliveries)} cảnh báo, cần đúng 1")
    return deliveries[0]


def seed_old_chat(cluster_id, episode_id):
    storage = import_module("query-api.src.assistant.storage")
    repository = storage.ConversationRepository()
    repository.ensure_ready()
    messages = [{"role": "user", "content": "Đợt đầu lỗi gì?"}, {"role": "assistant", "content": OLD_CHAT}]
    repository.append_turn(cluster_id, messages)
    repository.append_turn(cluster_id, messages, episode_id=episode_id)


def start_demo(client, auto_close):
    require(not (OUTPUT / "first.json").exists(), "Fixture đã có đợt 1. Dùng Recur để phát đợt 2.")
    service = f"recurrence-demo-{uuid4().hex[:8]}"
    start = datetime.now(timezone.utc) - timedelta(minutes=3)
    wave = send_wave(client, service, start, 502, 12)
    alert = run_worker(start + timedelta(seconds=30))
    row = next(row for row in alert["alerts"] if row["service"] == service)
    cluster_id = row["cluster_id"]
    path = f"{QUERY}/clusters/{cluster_id}"
    detail = json_response(client.get(path))
    episode = detail["incident"]
    require(detail["status"] == "alerted" and episode["status"] == "open", "Đợt 1 phải ở trạng thái Alerted và Chưa tiếp nhận")
    seed_old_chat(cluster_id, episode["episode_id"])
    write_artifact("first.json", {"cluster_id": cluster_id, "service": service, "episode": episode,
                                  "alert": alert, "trace_id": wave["trace_id"]})
    if auto_close:
        identity = {"episode_id": episode["episode_id"]}
        client.patch(path, json={**identity, "action": "acknowledge"}).raise_for_status()
        client.patch(path, json={**identity, "action": "resolve", "disposition": "confirmed_incident",
                                 "note": OLD_CHAT, "window_from": episode["window_from"],
                                 "window_to": episode["window_to"]}).raise_for_status()
    print(f"Đợt 1: {episode['episode_id']} - {row['incident_url']}")


def first_result():
    return json.loads((OUTPUT / "first.json").read_text(encoding="utf-8"))


def recur(client):
    first = first_result()
    require(not (OUTPUT / "recurrence.json").exists(), "Fixture đã có đợt 2. Dùng Verify để kiểm tra lại.")
    cluster_id = first["cluster_id"]
    detail = json_response(client.get(f"{QUERY}/clusters/{cluster_id}"))
    closed = detail["incident"]
    require(closed["status"] == "resolved" and closed["episode_id"] == first["episode"]["episode_id"],
            "Cần tiếp nhận và đóng đợt đầu trong Incident View trước khi tái phát.")
    start = max(datetime.now(timezone.utc) - timedelta(seconds=1),
                datetime.fromisoformat(closed["resolved_at"]) + timedelta(milliseconds=5))
    wave = send_wave(client, first["service"], start, 504, 16)
    alert = run_worker(start + timedelta(seconds=30))
    require(any(row["cluster_id"] == cluster_id for row in alert["alerts"]),
            "Cảnh báo thứ hai phải thuộc cùng cụm.")
    # Mất một log đã được tham chiếu và thiếu một trace khác để bài đánh giá có thể kiểm tra cả hai.
    client.delete(f"{SEARCH}/{wave['index']}/_doc/{wave['log_to_remove']}",
                  params={"refresh": "true"}).raise_for_status()
    verify(client, first, wave, alert)


def verify(client, first, wave, alert):
    cluster_id = first["cluster_id"]
    path = f"{QUERY}/clusters/{cluster_id}"
    detail = json_response(client.get(path))
    episodes = json_response(client.get(f"{path}/episodes"))
    current = episodes["current"]
    old_id = first["episode"]["episode_id"]
    require([item["episode_id"] for item in episodes["history"]] == [old_id]
            and current["episode"] == 2 and current["status"] == "open"
            and detail["status"] == "alerted",
            "Cần đúng hai đợt. Đợt 1 đóng, đợt 2 mở và đã cảnh báo.")
    evidence_path = f"{path}/episodes/{quote(current['episode_id'], safe='')}/evidence"
    evidence = json_response(client.get(evidence_path))
    traces = {trace["trace_id"]: trace["status"] for trace in evidence["traces"]}
    require(evidence["missing_logs"] == 1 and len(evidence["logs"]) == 15
            and all(log["service"] == first["service"] and log["stack_trace"] == STACK[504]
                    for log in evidence["logs"])
            and traces == {wave["trace_id"]: "available", wave["trace_missing"]: "not_found"},
            "Bằng chứng đợt mới không khớp: cần 15 log HTTP 504, 1 log thiếu, 1 trace có và 1 trace thiếu.")
    conversations = f"{QUERY}/assistant/clusters/{cluster_id}/conversation"
    for params in ({}, {"episode_id": old_id}):
        messages = json_response(client.get(conversations, params=params))["messages"]
        require(messages[-1]["content"] == OLD_CHAT, "Chat cũ không còn nguyên vẹn")
    triage = json_response(client.get(f"{QUERY}/clusters/triage",
                                      params={"mode": "needs_attention", "service": first["service"]}))
    require(any(item["cluster_id"] == cluster_id for item in triage["clusters"]), "Cụm chưa trở lại Cần xử lý")
    result = {
        "cluster_id": cluster_id, "service": first["service"], "episode_id": current["episode_id"],
        "old_episode_id": old_id, "old_trace_id": first["trace_id"], "old_chat": OLD_CHAT,
        "trace_id": wave["trace_id"], "trace_missing": wave["trace_missing"],
        "expected_stack": STACK[504], "evidence": evidence, "first_alert": first["alert"], "second_alert": alert,
    }
    write_artifact("recurrence.json", result)
    print(f"Đợt {current['episode']}: {current['episode_id']} - http://127.0.0.1:5174/clusters/{cluster_id}")
    print(f"Trace đợt 2: http://127.0.0.1:16687/jaeger/trace/{wave['trace_id']}")


def prepare_auth():
    seed_admin = import_module("query-api.src.seed_admin").seed_admin
    sessions = import_module("query-api.src.sessions")
    login_limits = import_module("query-api.src.login_limits")
    storage = import_module("ingestion.src.storage")
    store = storage.build_store()
    try:
        seed_admin()
        sessions.SessionRepository(store).ensure_ready()
        login_limits.LoginLimiter(store).ensure_ready()
    finally:
        store.client.close()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("start", "recur", "verify"))
    parser.add_argument("--auto-close", action="store_true")
    options = parser.parse_args()
    require(os.environ.get("OPENSEARCH_URL") == SEARCH and os.environ.get("LOG_INDEX") == LOG_INDEX
            and os.environ.get("ASSISTANT_CONVERSATIONS_INDEX") == "recurrence-assistant"
            and os.environ.get("ALERT_WEBHOOK_URL") == "http://127.0.0.1:8099/hook",
            "Cần chạy trong Docker Compose project demo #149.")
    if options.action == "start":
        prepare_auth()
    with httpx.Client(timeout=10) as client:
        auth = json_response(client.post(f"{QUERY}/auth/login", headers={"X-CSRF-Protection": "1"},
                                         json={"username": os.environ["QUERY_API_USERNAME"],
                                               "password": os.environ["QUERY_API_PASSWORD"]}))
        client.headers["Authorization"] = f"Bearer {auth['token']}"
        if options.action == "start":
            start_demo(client, options.auto_close)
        elif options.action == "recur":
            recur(client)
        else:
            result = json.loads((OUTPUT / "recurrence.json").read_text(encoding="utf-8"))
            verify(client, first_result(), result, result["second_alert"])


if __name__ == "__main__":
    main()
