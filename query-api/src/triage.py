"""Build the paged Dashboard queue from the current episode of each cluster."""

from collections import Counter
from typing import Literal

from clustering.src.incidents import utc_timestamp
from ingestion.src.storage import StorageError

TriageMode = Literal["needs_attention", "resolved", "all"]
WorkFilter = Literal["all", "unassigned", "pending", "in_progress", "mine", "pending_mine"]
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


def _work_groups(episode, viewer):
    owner = episode.get("assigned_to")
    pending = episode["status"] == "open"
    groups = {"all", ("pending" if owner else "unassigned") if pending else "in_progress"}
    if owner and owner == viewer:
        groups.add("mine")
        if pending:
            groups.add("pending_mine")
    return groups


def _priority(row):
    handling = row["handling"]
    if handling["status"] == "acknowledged":
        return 2
    return 1 if handling.get("assigned_to") else 0


def list_triage(clusters, incidents, *, since, mode, status, service, sort, direction, limit, offset,
                viewer=None, work="all", assignee=None):
    incident_available = incidents is not None
    if not incident_available and mode != "all":
        raise IncidentTriageUnavailable

    rows = []
    mode_counts = Counter(needs_attention=0, resolved=0, all=0)
    work_counts = Counter(all=0, unassigned=0, pending=0, in_progress=0, mine=0, pending_mine=0)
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
            detection = cluster["status"]
            service_name = cluster.get("service") or "unknown"
            matches_detection = status is None or detection == status
            matches_service = service is None or service_name == service
            needs_attention = handling_status in {"open", "acknowledged"}
            groups = _work_groups(episode, viewer) if needs_attention else set()
            matches_owner = not assignee or (episode and episode.get("assigned_to") == assignee)
            if matches_detection and matches_service:
                mode_counts["all"] += 1
                if needs_attention:
                    mode_counts["needs_attention"] += 1
                    if matches_owner:
                        work_counts.update(groups)
                elif handling_status == "resolved":
                    mode_counts["resolved"] += 1

            if mode == "needs_attention" and (work not in groups or not matches_owner):
                continue
            if mode == "resolved" and handling_status != "resolved":
                continue
            # Mỗi facet đếm sau khi áp dụng facet còn lại, trên toàn bộ kết quả.
            if matches_service:
                by_detection[detection] += 1
            if matches_detection:
                by_service[service_name] += 1
            if matches_detection and matches_service:
                row = {key: value for key, value in cluster.items() if key != "log_ids"}
                row["logs_total"] = len(cluster.get("log_ids") or [])
                row["handling"] = None if episode is None else {
                    key: episode.get(key) for key in (
                        "episode_id", "status", "revision", "assigned_to", "assigned_by", "assigned_at",
                        "acknowledged_by", "acknowledged_at", "resolved_by", "resolved_at",
                    )
                }
                rows.append(row)

    # A failure partway through the scan makes all handling data unavailable.
    if not incident_available:
        for row in rows:
            row["handling"] = None

    rows.sort(key=lambda row: row["cluster_id"])
    rows.sort(key=lambda row: _sort_value(row, sort, mode), reverse=sort == "default" or direction == "desc")
    if mode == "needs_attention":
        rows.sort(key=_priority)

    return {
        "total": len(rows),
        "clusters": rows[offset:offset + limit],
        "mode_counts": dict(mode_counts) if incident_available else {"all": mode_counts["all"]},
        "work_counts": dict(work_counts) if incident_available else {},
        "detection_counts": dict(by_detection),
        "service_counts": dict(by_service),
        "incident_available": incident_available,
    }
