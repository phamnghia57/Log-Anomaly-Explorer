"""Evidence retrieval for a selected incident episode."""

import re
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import partial

import httpx

from clustering.src.incidents import utc_timestamp
from clustering.src.storage import EPISODE_SAMPLE_LIMIT
from .assistant import config

MAX_TRACE_CHECKS = 5
TRACE_ID = re.compile(r"[0-9a-fA-F]{1,32}")


@dataclass(frozen=True)
class EpisodeSamples:
    logs: list[dict]
    scores: list[dict]
    trace_ids: list[str]
    missing_logs: int
    incomplete: bool
    truncated: bool


def _trace_status(client, trace_id):
    try:
        response = client.get(f"{config.JAEGER_QUERY_URL}/api/traces/{trace_id}")
        if response.status_code == 404:
            return "not_found"
        response.raise_for_status()
        data = response.json().get("data")
        if isinstance(data, list):
            return "available" if data else "not_found"
    except (httpx.HTTPError, ValueError, AttributeError):
        pass
    return "unavailable"


def _check_traces(trace_ids):
    if not config.JAEGER_QUERY_URL:
        statuses = ["unconfigured"] * len(trace_ids)
    elif trace_ids:
        with (httpx.Client(timeout=config.JAEGER_TIMEOUT_SECONDS) as client,
              ThreadPoolExecutor(max_workers=MAX_TRACE_CHECKS) as executor):
            statuses = list(executor.map(partial(_trace_status, client), trace_ids))
    else:
        statuses = []
    return [{"trace_id": trace_id, "status": status} for trace_id, status in zip(trace_ids, statuses)]


def collect_episode_samples(cluster_store, log_store, cluster_id, start, end):
    points, truncated = cluster_store.episode_evidence_points(cluster_id, start.isoformat(), end.isoformat()) \
        if start < end else ([], False)
    refs = {}
    scores = []
    incomplete = False
    for point in points:
        incomplete |= "evidence_refs" not in point
        truncated |= point.get("evidence_truncated", False)
        if (point.get("first_seen") and point.get("last_seen")
                and start <= utc_timestamp(point["first_seen"]) <= utc_timestamp(point["last_seen"]) < end):
            scores.append({field: point[field] for field in ("first_seen", "last_seen", "score", "status")})
        for ref in point.get("evidence_refs", []):
            if start <= utc_timestamp(ref["timestamp"]) < end:
                refs.setdefault(ref["log_id"], ref)
    ordered = sorted(refs.values(), key=lambda ref: (utc_timestamp(ref["timestamp"]), ref["log_id"]), reverse=True)
    sample = ordered[:EPISODE_SAMPLE_LIMIT]
    log_ids = [ref["log_id"] for ref in sample]
    logs_by_id = {log["log_id"]: log for log in log_store.get_logs(log_ids)} if log_ids else {}
    logs = []
    for ref in sample:
        log = logs_by_id.get(ref["log_id"])
        if log and utc_timestamp(log["timestamp"]) == utc_timestamp(ref["timestamp"]):
            logs.append(log)
    trace_ids = list(dict.fromkeys(ref["trace_id"] for ref in sample
                                  if TRACE_ID.fullmatch(ref.get("trace_id") or "")))
    scores.sort(key=lambda point: utc_timestamp(point["last_seen"]))
    return EpisodeSamples(logs, scores, trace_ids, len(log_ids) - len(logs), incomplete, truncated or len(ordered) > len(sample))


def read_episode_evidence(cluster_store, log_store, cluster_id, start, end):
    sample = collect_episode_samples(cluster_store, log_store, cluster_id, start, end)
    return {
        "window_from": start.isoformat(), "window_to": end.isoformat(),
        "logs": sample.logs, "missing_logs": sample.missing_logs,
        "traces": _check_traces(sample.trace_ids[:MAX_TRACE_CHECKS]),
        "incomplete": sample.incomplete, "truncated": sample.truncated or len(sample.trace_ids) > MAX_TRACE_CHECKS,
    }
