"""Evidence retrieval for a selected incident episode."""

import re
from concurrent.futures import ThreadPoolExecutor
from functools import partial

import httpx

from clustering.src.incidents import utc_timestamp
from clustering.src.storage import EPISODE_SAMPLE_LIMIT
from .assistant import config

MAX_TRACE_CHECKS = 5
TRACE_ID = re.compile(r"[0-9a-fA-F]{1,32}")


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


def read_episode_evidence(cluster_store, log_store, cluster_id, start, end):
    points, truncated = cluster_store.episode_evidence_points(cluster_id, start.isoformat(), end.isoformat()) \
        if start < end else ([], False)
    refs = {}
    incomplete = False
    for point in points:
        incomplete |= "evidence_refs" not in point
        truncated |= point.get("evidence_truncated", False)
        for ref in point.get("evidence_refs", []):
            if start <= utc_timestamp(ref["timestamp"]) < end:
                refs.setdefault(ref["log_id"], ref)
    ordered = sorted(refs.values(), key=lambda ref: (utc_timestamp(ref["timestamp"]), ref["log_id"]), reverse=True)
    sample = ordered[:EPISODE_SAMPLE_LIMIT]
    log_ids = [ref["log_id"] for ref in sample]
    logs_by_id = {log["log_id"]: log for log in log_store.get_logs(log_ids)} if log_ids else {}
    logs = [logs_by_id[log_id] for log_id in log_ids if log_id in logs_by_id]
    trace_ids = list(dict.fromkeys(ref["trace_id"] for ref in sample
                                  if TRACE_ID.fullmatch(ref.get("trace_id") or "")))
    return {
        "window_from": start.isoformat(), "window_to": end.isoformat(),
        "logs": logs, "missing_logs": len(log_ids) - len(logs),
        "traces": _check_traces(trace_ids[:MAX_TRACE_CHECKS]),
        "incomplete": incomplete, "truncated": truncated or len(ordered) > len(sample) or len(trace_ids) > MAX_TRACE_CHECKS,
    }
