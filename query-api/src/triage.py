"""Build the paged Dashboard queue from the current episode of each cluster."""

from collections import Counter
from typing import Literal

from clustering.src.incidents import utc_timestamp
from ingestion.src.storage import StorageError

TriageMode = Literal["needs_attention", "resolved", "all"]
DetectionStatus = Literal["normal", "anomalous", "alerted"]
TriageSort = Literal["default", "last_seen", "score", "logs"]
SortDirection = Literal["asc", "desc"]


class IncidentTriageUnavailable(StorageError):
    pass


def _sort_value(cluster, field, mode):
    if field == "score" or (field == "default" and mode == "all"):
        return cluster["score"]
    if field == "logs":
        return cluster["logs_total"]
    if field == "default" and mode == "resolved":
        return utc_timestamp(cluster["handling"]["resolved_at"])
    return utc_timestamp(cluster["last_seen"])


def list_triage(clusters, incidents, *, since, mode, status, service, sort, direction, limit, offset):
    incident_available = incidents is not None
    if not incident_available and mode != "all":
        raise IncidentTriageUnavailable

    rows = []
    by_detection = Counter()
    by_service = Counter()
    for batch in clusters.iter_triage_batches(since=since):
        episodes = {}
        if incident_available:
            try:
                episodes = incidents.current_batch(batch)
            except StorageError as exc:
                if mode != "all":
                    raise IncidentTriageUnavailable from exc
                incident_available = False

        for cluster in batch:
            episode = episodes.get(cluster["cluster_id"])
            handling_status = episode["status"] if episode is not None else None
            if mode == "needs_attention" and handling_status not in {"open", "acknowledged"}:
                continue
            if mode == "resolved" and handling_status != "resolved":
                continue

            detection = cluster["status"]
            service_name = cluster.get("service") or "unknown"
            matches_detection = status is None or detection == status
            matches_service = service is None or service_name == service
            # Mỗi facet đếm sau khi áp dụng facet còn lại, trên toàn bộ kết quả.
            if matches_service:
                by_detection[detection] += 1
            if matches_detection:
                by_service[service_name] += 1
            if matches_detection and matches_service:
                row = {key: value for key, value in cluster.items() if key != "log_ids"}
                row["logs_total"] = len(cluster.get("log_ids") or [])
                row["handling"] = None if episode is None else {
                    "episode_id": episode["episode_id"],
                    "status": handling_status,
                    "resolved_at": episode.get("resolved_at"),
                }
                rows.append(row)

    # A failure partway through the scan makes all handling data unavailable.
    if not incident_available:
        for row in rows:
            row["handling"] = None

    rows.sort(key=lambda row: row["cluster_id"])
    rows.sort(key=lambda row: _sort_value(row, sort, mode), reverse=sort == "default" or direction == "desc")
    if mode == "needs_attention":
        rows.sort(key=lambda row: row["handling"]["status"] != "open")

    return {
        "total": len(rows),
        "clusters": rows[offset:offset + limit],
        "detection_counts": dict(by_detection),
        "service_counts": dict(by_service),
        "incident_available": incident_available,
    }
