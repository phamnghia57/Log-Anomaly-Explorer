"""Đo golden set #149 trên fixture của Docker Compose project recurrence."""
from __future__ import annotations

import argparse
import csv
import json
import os
import pathlib
import re
import time
from datetime import datetime, timezone
from urllib.parse import quote

import httpx

import run_assistant_golden as golden

QUESTIONS = pathlib.Path(__file__).with_name("assistant-recurrence-questions.json")
FIELDS = [*golden.FIELDS, "episode_id"]
FIXTURE_TARGET = ("http://query-api:8002", "http://opensearch:9200", "recurrence-assistant")


def require_fixture_target():
    if (golden.BASE_URL, golden.OPENSEARCH_URL, golden.CONVERSATIONS_INDEX) != FIXTURE_TARGET:
        raise ValueError("Lượt đo tái phát chỉ chạy trong Docker Compose project demo #149.")


def bind_questions(fixture):
    if not isinstance(fixture, dict):
        raise ValueError("Manifest phải là JSON object.")
    cluster_id = fixture.get("cluster_id")
    if not isinstance(cluster_id, str) or not re.fullmatch(r"[a-f0-9]{16}", cluster_id):
        raise ValueError("Manifest thiếu cluster_id của fixture.")
    if (fixture.get("episode_id") != f"{cluster_id}:2"
            or fixture.get("old_episode_id") != f"{cluster_id}:1"):
        raise ValueError("Manifest phải có hai đợt của cùng một cụm.")
    if not isinstance(fixture.get("service"), str) or not re.fullmatch(r"recurrence-demo-[a-f0-9]{8}", fixture["service"]):
        raise ValueError("Manifest phải thuộc service recurrence-demo.")
    ids = [fixture.get(field) for field in ("old_trace_id", "trace_id", "trace_missing")]
    if any(not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{32}", value) for value in ids) or len(set(ids)) != 3:
        raise ValueError("Manifest phải có ba trace ID khác nhau.")
    questions = json.loads(QUESTIONS.read_text(encoding="utf-8"))
    bound = [{**item, "cluster_id": cluster_id, "episode_id": fixture["episode_id"],
              "question": item["question"].format_map(fixture), "expected": item["expected"].format_map(fixture)}
             for item in questions]
    return golden.validate_questions(bound)


def verify_fixture(client, token, fixture):
    headers = {"Authorization": f"Bearer {token}"}
    cluster_id = fixture["cluster_id"]
    episode_id = fixture["episode_id"]
    clusters = f"{golden.BASE_URL}/clusters/{cluster_id}/episodes"
    episodes = client.get(clusters, headers=headers)
    episodes.raise_for_status()
    state = episodes.json()
    if (state["current"]["episode_id"] != episode_id or state["current"]["status"] != "open"
            or not any(episode["episode_id"] == fixture["old_episode_id"] and episode["status"] == "resolved"
                       for episode in state["history"])):
        raise ValueError("Trạng thái các đợt đã thay đổi. Cần đợt 1 đã đóng và đợt 2 còn mở.")
    evidence = client.get(f"{clusters}/{quote(episode_id, safe='')}/evidence", headers=headers)
    evidence.raise_for_status()
    if evidence.json() != fixture["evidence"]:
        raise ValueError("Bằng chứng đợt 2 đã đổi từ lúc tạo fixture.")
    conversation = f"{golden.BASE_URL}/assistant/clusters/{cluster_id}/conversation"
    for params in ({}, {"episode_id": fixture["old_episode_id"]}):
        saved = client.get(conversation, params=params, headers=headers)
        saved.raise_for_status()
        if not any(message.get("role") == "assistant" and message.get("content") == fixture["old_chat"]
                   for message in saved.json()["messages"]):
            raise ValueError("Fixture thiếu kết luận đã lưu của đợt 1.")


def run(client, fixture, *, token, delay):
    require_fixture_target()
    questions = bind_questions(fixture)
    verify_fixture(client, token, fixture)
    # Chỉ xoá chat của đợt được chấm. Chat theo cụm và đợt đã đóng là dữ liệu kiểm thử.
    document = quote(f"episode:{fixture['episode_id']}", safe="")
    reset_url = f"{golden.OPENSEARCH_URL}/{golden.CONVERSATIONS_INDEX}/_doc/{document}"
    results = []
    for index, question in enumerate(questions):
        asked_at = datetime.now(timezone.utc).isoformat()
        try:
            reset = client.delete(reset_url)
            if reset.status_code != 404:
                reset.raise_for_status()
            asked_at = datetime.now(timezone.utc).isoformat()
            answer, latency = golden.ask(client, token, question["cluster_id"], question["question"],
                                         episode_id=question["episode_id"])
            error = "" if answer else "Empty assistant response"
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            answer, latency, error = "", "", f"{type(exc).__name__}: {exc}"
        results.append({**question, "asked_at": asked_at, "answer": answer, "latency_s": latency, "error": error})
        print(f"[{index + 1}/{len(questions)}] {question['id']}: {error or f'{latency}s'}", flush=True)
        if delay > 0 and index < len(questions) - 1:
            time.sleep(delay)
    verify_fixture(client, token, fixture)
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", type=pathlib.Path, required=True)
    parser.add_argument("--output", type=pathlib.Path, required=True)
    parser.add_argument("--delay", type=float, default=10)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("Output đã tồn tại. Hãy giữ kết quả cũ và dùng tên khác.")
    if args.delay < 0:
        parser.error("Delay phải >= 0.")
    try:
        require_fixture_target()
        fixture = json.loads(args.fixture.read_text(encoding="utf-8"))
        with httpx.Client(timeout=300.0) as client:
            token = golden.login(client, os.environ["QUERY_API_USERNAME"], os.environ["QUERY_API_PASSWORD"])
            started_at = datetime.now(timezone.utc).isoformat()
            results = run(client, fixture, token=token, delay=args.delay)
            ended_at = datetime.now(timezone.utc).isoformat()
        with args.output.open("x", encoding="utf-8", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=FIELDS)
            writer.writeheader()
            writer.writerows(results)
    except (httpx.HTTPError, KeyError, ValueError, OSError) as exc:
        parser.exit(1, f"{type(exc).__name__}: {exc}\n")
    session_id = f"episode:{fixture['episode_id']}"
    print(f"Langfuse session {session_id}, UTC: {started_at} .. {ended_at}")
    return int(any(row["error"] for row in results))


if __name__ == "__main__":
    raise SystemExit(main())
