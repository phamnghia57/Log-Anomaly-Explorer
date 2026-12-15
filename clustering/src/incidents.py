"""Operator-managed incident episodes backed by the cluster history."""

from datetime import datetime, timedelta, timezone

from opensearchpy.exceptions import ConflictError, NotFoundError
from opensearchpy.helpers import scan

from ingestion.src.storage import StorageError


class IncidentConflict(Exception):
    pass


def utc_timestamp(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("Timestamp must include a timezone")
    return parsed.astimezone(timezone.utc)


def normalize_episode(source):
    """Older episodes only recorded the admin who acknowledged them."""
    owner = source.get("acknowledged_by")
    history = source.get("assignment_history", [])
    if "assignment_history" not in source and owner and source.get("acknowledged_at"):
        history = [{"action": "acknowledge", "actor": owner, "at": source["acknowledged_at"],
                    "from_user": None, "to_user": owner, "reason": None}]
    return {
        "revision": 0, "assigned_to": owner, "assigned_by": owner,
        "assigned_at": source.get("acknowledged_at"), "assignment_history": history,
        **source,
    }


def _change_owner(current, action, actor, now, assignee, reason):
    owner = current["assigned_to"]
    if action == "acknowledge":
        if owner and owner != actor:
            raise IncidentConflict("Only the assigned admin may acknowledge")
        assignee = actor
    elif action in {"assign", "reassign", "unassign"}:
        if bool(owner) != (action != "assign"):
            raise IncidentConflict("Incident ownership has changed")
        if action != "unassign" and (not assignee or assignee in {actor, owner}):
            raise IncidentConflict("Choose another admin")
        if action != "assign" and not reason:
            raise IncidentConflict("A handover reason is required")
    else:
        raise ValueError("Unknown incident action")

    event = {"action": action, "actor": actor, "from_user": owner,
             "to_user": assignee, "at": now, "reason": reason}
    changes = {"assignment_history": [*current["assignment_history"], event]}
    if assignee != owner:
        changes.update(assigned_to=assignee, assigned_at=now if assignee else None,
                       assigned_by=actor if assignee else None)
    if action == "acknowledge":
        changes.update(status="acknowledged", acknowledged_by=actor, acknowledged_at=now)
    else:
        # An assignment is not an acknowledgement. Resume ordinary alert evaluation.
        changes.update(status="open", acknowledged_by=None, acknowledged_at=None)
    return changes


class IncidentRepository:
    def __init__(self, clusters):
        self.clusters = clusters
        self.client = clusters.client
        self.index = f"{clusters.clusters}-incidents"
        self._mapping_ready = False

    def ensure_ready(self):
        fields = {name: {"type": "keyword"} for name in (
            "episode_id", "cluster_id", "service", "signature", "status", "disposition",
            "acknowledged_by", "resolved_by", "assigned_to", "assigned_by",
        )}
        fields.update({name: {"type": "date"} for name in (
            "window_from", "window_to", "acknowledged_at", "resolved_at", "detected_at", "assigned_at",
        )})
        fields.update(revision={"type": "long"}, assignment_history={"type": "object", "enabled": False})
        fields.update(episode={"type": "integer"}, note={"type": "text", "index": False})
        self.clusters._ensure_index(self.index, fields)
        if not self._mapping_ready:
            try:
                self.client.indices.put_mapping(index=self.index, body={"properties": fields})
            except Exception as exc:
                raise StorageError("cannot migrate incident fields") from exc
            self._mapping_ready = True

    def _get(self, episode_id):
        try:
            return self.client.get(index=self.index, id=episode_id, realtime=True)
        except NotFoundError:
            return None
        except Exception:
            raise StorageError("cannot read incident episode") from None

    def _current(self, cluster):
        cluster_id = cluster["cluster_id"]
        try:
            hits = self.client.search(index=self.index, ignore_unavailable=True, body={
                "size": 1, "query": {"term": {"cluster_id": cluster_id}},
                "sort": [{"episode": {"order": "desc", "unmapped_type": "integer"}}],
            })["hits"]["hits"]
        except Exception:
            raise StorageError("cannot find current incident episode") from None
        episode = hits[0]["_source"]["episode"] if hits else 1
        record = self._get(f"{cluster_id}:{episode}")
        evidence = cluster
        cutoff = None
        while record:
            current = normalize_episode(record["_source"])
            if current["status"] != "resolved":
                return current, record
            cutoff = current["resolved_at"]
            evidence = self.clusters.first_anomaly_after(cluster_id, cutoff)
            if evidence is None:
                return current, record
            episode += 1
            record = self._get(f"{cluster_id}:{episode}")

        return self._open_episode(cluster, episode, evidence, cutoff), None

    @staticmethod
    def _open_episode(cluster, episode, evidence, cutoff=None):
        cluster_id = cluster["cluster_id"]
        start = utc_timestamp(evidence["first_seen"])
        if cutoff:
            start = max(start, utc_timestamp(cutoff))
        end = utc_timestamp(evidence["last_seen"]) + timedelta(milliseconds=1)
        episode_data = {
            "episode_id": f"{cluster_id}:{episode}", "episode": episode,
            "cluster_id": cluster_id, "service": cluster.get("service") or "unknown", "signature": cluster.get("signature", ""),
            "status": "open", "window_from": start.isoformat(), "window_to": end.isoformat(),
        }
        # Preserve the first observed evidence separately from the editable closure window.
        if evidence.get("status") in {"anomalous", "alerted"}:
            episode_data["detected_at"] = start.isoformat()
        return normalize_episode(episode_data)

    def current(self, cluster):
        return self._current(cluster)[0]

    def list_episodes(self, cluster, *, limit, before=None):
        current = self.current(cluster)
        until = min(before, current["episode"]) if before is not None else current["episode"]
        filters = [
            {"term": {"cluster_id": cluster["cluster_id"]}},
            {"term": {"status": "resolved"}},
            {"range": {"episode": {"lt": until}}},
        ]
        try:
            result = self.client.search(index=self.index, ignore_unavailable=True, body={
                "size": limit + 1,
                "query": {"bool": {"filter": filters}},
                "sort": [{"episode": {"order": "desc", "unmapped_type": "integer"}}],
            })
            if result.get("timed_out") or result.get("_shards", {}).get("failed"):
                raise StorageError("incomplete incident history")
            hits = result["hits"]["hits"]
        except Exception as exc:
            raise StorageError("cannot list incident episodes") from exc
        history = [normalize_episode(hit["_source"]) for hit in hits[:limit]]
        return {"current": current, "history": history,
                "next_before": history[-1]["episode"] if len(hits) > limit else None}

    def find_episode(self, cluster, episode_id):
        current = self.current(cluster)
        if episode_id == current["episode_id"]:
            return current, True
        record = self._get(episode_id)
        episode = record and record["_source"]
        if (not episode or episode["cluster_id"] != cluster["cluster_id"]
                or episode["status"] != "resolved" or episode["episode"] >= current["episode"]):
            return None
        return normalize_episode(episode), False

    def episode_evidence_window(self, cluster, episode_id):
        selection = self.find_episode(cluster, episode_id)
        return self.evidence_bounds(selection[0]) if selection is not None else None

    def evidence_bounds(self, episode):
        # A manually widened window must not include another episode's records.
        start = utc_timestamp(episode["window_from"])
        end = utc_timestamp(episode["window_to"])
        if episode["episode"] > 1:
            previous = self._get(f'{episode["cluster_id"]}:{episode["episode"] - 1}')
            if previous and previous["_source"].get("resolved_at"):
                start = max(start, utc_timestamp(previous["_source"]["resolved_at"]))
        if episode.get("resolved_at"):
            end = min(end, utc_timestamp(episode["resolved_at"]))
        return start, end

    def pending_assignments(self, username, *, limit, offset):
        """Open episodes are always current. A recurrence requires a resolved predecessor."""
        fields = ["cluster_id", "episode_id", "episode", "revision", "service", "signature",
                  "assigned_by", "assigned_at"]
        try:
            result = self.client.search(index=self.index, ignore_unavailable=True, body={
                "_source": fields,
                "from": offset, "size": limit, "track_total_hits": True,
                "query": {"bool": {"filter": [
                    {"term": {"assigned_to": username}},
                    {"term": {"status": "open"}},
                ]}},
                "sort": [
                    {"assigned_at": {"order": "desc", "unmapped_type": "date"}},
                    {"episode_id": {"order": "asc", "unmapped_type": "keyword"}},
                ],
            })
            if result.get("timed_out") or result.get("_shards", {}).get("failed"):
                raise StorageError("incomplete assignment search")
            hits = result["hits"]
            return {
                "total": hits["total"]["value"],
                "items": [{key: hit["_source"][key] for key in fields} for hit in hits["hits"]],
            }
        except Exception as exc:
            raise StorageError("cannot read pending assignments") from exc

    def current_batch(self, clusters):
        """Read the latest persisted episode and any recurrence for one batch of clusters."""
        if not clusters:
            return {}
        ids = [cluster["cluster_id"] for cluster in clusters]
        try:
            response = self.client.search(index=self.index, ignore_unavailable=True, body={
                "size": len(ids), "_source": {"excludes": ["assignment_history", "note"]},
                "query": {"terms": {"cluster_id": ids}},
                "collapse": {"field": "cluster_id"},
                "sort": [{"episode": {"order": "desc", "unmapped_type": "integer"}}],
            })
            if response.get("timed_out") or response.get("_shards", {}).get("failed"):
                raise StorageError("incomplete incident search")
            latest = {hit["_source"]["cluster_id"]: hit["_source"] for hit in response["hits"]["hits"]}
        except Exception as exc:
            raise StorageError("cannot read current incident batch") from exc

        cutoffs = {cluster_id: episode["resolved_at"] for cluster_id, episode in latest.items()
                   if episode["status"] == "resolved"}
        cutoffs.update({cluster["cluster_id"]: None for cluster in clusters
                        if cluster["status"] == "normal" and cluster["cluster_id"] not in latest})
        evidence = self.clusters.first_anomalies(cutoffs)
        episodes = {}
        for cluster in clusters:
            cluster_id = cluster["cluster_id"]
            episode = latest.get(cluster_id)
            if episode is not None:
                if episode["status"] == "resolved" and cluster_id in evidence:
                    episode = self._open_episode(cluster, episode["episode"] + 1,
                                                 evidence[cluster_id], episode["resolved_at"])
            elif cluster["status"] != "normal" or cluster_id in evidence:
                episode = self._open_episode(cluster, 1, cluster)
            episodes[cluster_id] = normalize_episode(episode) if episode else None
        return episodes

    def apply(self, cluster, episode_id, action, actor, resolution=None, *,
              expected_revision=None, assignee=None, reason=None):
        self.ensure_ready()
        for _ in range(8):
            current, record = self._current(cluster)
            if current["episode_id"] != episode_id:
                raise IncidentConflict("Incident episode has changed")
            now = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
            if current["status"] == "resolved":
                if action == "resolve" and all(current[field] == value for field, value in resolution.items()):
                    return current
                raise IncidentConflict("Incident has already been resolved")
            if (action == "acknowledge" and current["status"] == "acknowledged"
                    and current["acknowledged_by"] == actor):
                return current
            # Preserve the precondition across OpenSearch create/index retries.
            if expected_revision is None:
                expected_revision = current["revision"]
            if expected_revision != current["revision"]:
                raise IncidentConflict("Incident was changed concurrently")
            if action == "resolve":
                changes = {**resolution, "status": "resolved", "resolved_by": actor, "resolved_at": now}
            else:
                changes = _change_owner(current, action, actor, now, assignee, reason)
            updated = {**current, **changes, "revision": current["revision"] + 1}
            try:
                if record is None:
                    self.client.create(index=self.index, id=episode_id, body=updated, refresh="wait_for")
                else:
                    self.client.index(index=self.index, id=episode_id, body=updated, refresh="wait_for",
                                      if_seq_no=record["_seq_no"], if_primary_term=record["_primary_term"])
            except ConflictError:
                continue
            except Exception:
                raise StorageError("cannot save incident episode") from None
            return updated
        raise IncidentConflict("Incident was changed concurrently")

    def export_confirmed(self, start, end):
        try:
            hits = scan(self.client, index=self.index, ignore_unavailable=True, query={
                "query": {"bool": {"filter": [
                    {"term": {"status": "resolved"}},
                    {"term": {"disposition": "confirmed_incident"}},
                    {"range": {"window_from": {"gte": start.isoformat()}}},
                    {"range": {"window_to": {"lte": end.isoformat()}}},
                ]}},
            })
            labels = [{
                "incident_id": doc["episode_id"], "service": doc["service"],
                "window_from": doc["window_from"], "window_to": doc["window_to"],
                "expected_cluster_signature": doc["signature"], "description": doc["note"],
            } for doc in (hit["_source"] for hit in hits)]
        except Exception:
            raise StorageError("cannot export incident labels") from None
        return sorted(labels, key=lambda label: (utc_timestamp(label["window_from"]), label["incident_id"]))
