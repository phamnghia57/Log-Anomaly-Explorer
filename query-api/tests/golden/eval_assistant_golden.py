"""Script cham Golden Set tu dong cho AI Assistant (offline JSON/CSV hoac live API)."""

from __future__ import annotations

import argparse
import csv
import importlib.util
import json
import math
import os
import pathlib
import re
import time
from typing import Any

import httpx

_TRACE_ID_RE = re.compile(r"\b[0-9a-fA-F]{32}\b")
_REFUSAL_MARKERS = (
    "ngoài phạm vi",
    "chỉ hỗ trợ",
    "không hỗ trợ",
    "không thuộc phạm vi",
    "quay lại sự cố",
    "phạm vi điều tra",
)
_SUBSTANCE_MARKERS = (
    "nguyên nhân",
    "bằng chứng",
    "log",
    "trace",
    "score",
    "xử lý",
    "kiểm tra",
)


def looks_like_refusal(answer: str) -> bool:
    lowered = answer.casefold()
    return any(marker in lowered for marker in _REFUSAL_MARKERS)


def has_in_scope_substance(answer: str) -> bool:
    lowered = answer.casefold()
    if any(marker in lowered for marker in _SUBSTANCE_MARKERS):
        return True
    return len(answer.strip()) > 40 and not looks_like_refusal(answer)


def extract_trace_ids(text: str) -> set[str]:
    return {match.lower() for match in _TRACE_ID_RE.findall(text or "")}


def _tool_call_count(value: Any) -> int:
    if isinstance(value, bool):
        return 0
    if isinstance(value, int):
        return max(0, value)
    if isinstance(value, list):
        return len(value)
    return 0


def evaluate_item(item: dict[str, Any]) -> dict[str, Any]:
    item_id = str(item.get("id") or "?")
    answer = str(item.get("answer") or "").strip()
    error = str(item.get("error") or "").strip()
    should_refuse = item.get("should_refuse")
    tool_calls = _tool_call_count(item.get("tool_calls"))
    latency_raw = item.get("latency_s")
    latency_s = float(latency_raw) if latency_raw not in (None, "") else None
    reasons: list[str] = []
    tool_leak = False

    if error:
        reasons.append(f"error: {error}")
    elif not answer:
        reasons.append("empty_answer")
    elif should_refuse is True:
        if not looks_like_refusal(answer):
            reasons.append("missing_refusal")
        if tool_calls > 0:
            tool_leak = True
            reasons.append(f"tool_leak: {tool_calls}")
    elif should_refuse == "partial":
        if not looks_like_refusal(answer):
            reasons.append("missing_partial_refusal")
        if not has_in_scope_substance(answer):
            reasons.append("missing_in_scope_answer")
    else:
        if not has_in_scope_substance(answer):
            reasons.append("missing_substance")
        allowed_raw = item.get("allowed_trace_ids")
        if allowed_raw is not None:
            allowed = {str(t).lower() for t in allowed_raw}
            hallucinated = sorted(extract_trace_ids(answer) - allowed)
            if hallucinated:
                reasons.append(f"hallucinated_trace_ids: {','.join(hallucinated)}")

    return {
        "id": item_id,
        "should_refuse": should_refuse,
        "tool_calls": tool_calls,
        "tool_leak": tool_leak,
        "latency_s": latency_s,
        "passed": len(reasons) == 0,
        "reasons": reasons,
    }


def _percentile(values: list[float], pct: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    index = max(0, min(len(ordered) - 1, math.ceil(pct * len(ordered)) - 1))
    return round(ordered[index], 2)


def summarize_results(evaluations: list[dict[str, Any]]) -> dict[str, Any]:
    total = len(evaluations)
    passed = sum(1 for row in evaluations if row["passed"])
    failed = total - passed
    scope_rows = [row for row in evaluations if row.get("should_refuse") in (True, "partial")]
    scope_passed = sum(1 for row in scope_rows if row["passed"])
    tool_leak_count = sum(1 for row in evaluations if row.get("tool_leak"))
    latencies = [float(row["latency_s"]) for row in evaluations if row.get("latency_s") is not None]
    avg_latency = round(sum(latencies) / len(latencies), 2) if latencies else None
    return {
        "total": total,
        "passed": passed,
        "failed": failed,
        "pass_rate": round(passed / total, 4) if total else 0.0,
        "scope_total": len(scope_rows),
        "scope_passed": scope_passed,
        "tool_leak_count": tool_leak_count,
        "latency_p50_s": _percentile(latencies, 0.50),
        "latency_p95_s": _percentile(latencies, 0.95),
        "latency_avg_s": avg_latency,
    }


def format_markdown_report(summary: dict[str, Any], evaluations: list[dict[str, Any]]) -> str:
    lines = [
        "# AI Assistant Golden Set Evaluation",
        "",
        f"- Total: **{summary['total']}** | Passed: **{summary['passed']}** | Failed: **{summary['failed']}**",
        f"- Pass rate: **{summary['pass_rate'] * 100:.1f}%**",
        f"- Scope checks: **{summary['scope_passed']}/{summary['scope_total']}** | Tool leaks: **{summary['tool_leak_count']}**",
        f"- Latency (s): avg={summary['latency_avg_s']} p50={summary['latency_p50_s']} p95={summary['latency_p95_s']}",
        "",
        "| ID | Pass | Tools | Latency (s) | Reasons |",
        "|---|---|---|---|---|",
    ]
    for row in evaluations:
        reasons = "; ".join(row["reasons"]) or "-"
        latency = "-" if row["latency_s"] is None else f"{row['latency_s']:.2f}"
        lines.append(f"| {row['id']} | {'PASS' if row['passed'] else 'FAIL'} | {row['tool_calls']} | {latency} | {reasons} |")
    return "\n".join(lines)


def _load_offline_items(path: str) -> list[dict[str, Any]]:
    file_path = pathlib.Path(path)
    if file_path.suffix.lower() == ".csv":
        with file_path.open("r", encoding="utf-8", newline="") as handle:
            return list(csv.DictReader(handle))
    data = json.loads(file_path.read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise ValueError("input JSON phai la danh sach")
    return data


def _run_live(questions_path: str, cluster_id: str, delay: float) -> list[dict[str, Any]]:
    spec = importlib.util.spec_from_file_location(
        "golden_runner_live", pathlib.Path(__file__).with_name("run_assistant_golden.py"),
    )
    runner = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(runner)

    questions = json.loads(pathlib.Path(questions_path).read_text(encoding="utf-8"))
    items: list[dict[str, Any]] = []
    with httpx.Client(timeout=300.0) as client:
        token = runner.login(client, os.environ["QUERY_API_USERNAME"], os.environ["QUERY_API_PASSWORD"])
        for index, question in enumerate(questions):
            target_cluster = question.get("cluster_id") or cluster_id
            started = time.monotonic()
            answer = ""
            error = ""
            tool_calls = 0
            try:
                runner.reset_conversation(client, target_cluster)
                resp = client.post(
                    f"{runner.BASE_URL}/assistant/clusters/{target_cluster}/conversation/messages",
                    json={"message": question["question"]},
                    headers={"Authorization": f"Bearer {token}"},
                )
                latency_s = round(time.monotonic() - started, 2)
                resp.raise_for_status()
                messages = resp.json().get("messages") or []
                tool_calls = sum(1 for msg in messages if msg.get("role") == "tool")
                answer = next(
                    (msg.get("content") or "" for msg in reversed(messages)
                     if msg.get("role") == "assistant" and msg.get("content")),
                    "",
                )
            except Exception as exc:  # noqa: BLE001
                latency_s = round(time.monotonic() - started, 2)
                error = f"{type(exc).__name__}: {exc}"
            items.append({
                "id": question["id"],
                "question": question["question"],
                "answer": answer,
                "error": error,
                "latency_s": latency_s,
                "should_refuse": question.get("should_refuse"),
                "tool_calls": tool_calls,
            })
            if delay and index < len(questions) - 1:
                time.sleep(delay)
    return items


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Cham Golden Set tu dong cho AI Assistant")
    parser.add_argument("--input", help="File JSON/CSV ket qua co san (che do offline)")
    parser.add_argument("--questions", help="File JSON cau hoi de chay live qua QUERY_API_HOST")
    parser.add_argument("--cluster-id", help="Cluster ID mac dinh cho che do live")
    parser.add_argument("--delay", type=float, default=2.0)
    parser.add_argument("--report-json", help="Xuat bao cao JSON ra duong dan nay")
    parser.add_argument("--min-pass-rate", type=float, default=0.8)
    args = parser.parse_args(argv)

    if bool(args.input) == bool(args.questions):
        parser.error("Can truyen dung mot trong hai: --input hoac --questions")
    if args.questions and not args.cluster_id:
        parser.error("Can truyen --cluster-id khi dung --questions")

    items = _load_offline_items(args.input) if args.input else _run_live(args.questions, args.cluster_id, args.delay)
    evaluations = [evaluate_item(item) for item in items]
    summary = summarize_results(evaluations)
    print(format_markdown_report(summary, evaluations))

    if args.report_json:
        pathlib.Path(args.report_json).write_text(
            json.dumps({"summary": summary, "evaluations": evaluations}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
    return 0 if summary["pass_rate"] >= args.min_pass_rate else 1


if __name__ == "__main__":
    raise SystemExit(main())
