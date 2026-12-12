"""Cluster storage using ingestion's configured OpenSearch client."""
import os

from ingestion.src.storage import OpenSearchLogStore, StorageError, build_store

EPISODE_SAMPLE_LIMIT = 50
EPISODE_WINDOW_LIMIT = 100
EPISODE_HISTORY_FIELDS = {
    "evidence_refs": {"type": "object", "enabled": False},
    "evidence_truncated": {"type": "boolean", "index": False},
}


class OpenSearchStore:
    def __init__(self, log_store=None):
        self.log_store = log_store if log_store is not None else build_store()
        if not isinstance(self.log_store, OpenSearchLogStore):
            raise ValueError("Clustering requires STORAGE_BACKEND=opensearch")
        self.client = self.log_store.client
        self.logs = self.log_store.read_indices
        self.clusters = os.getenv("CLUSTER_INDEX", "clusters")
        self.history = os.getenv("HISTORY_INDEX", "cluster-history")

    @property
    def alert_state(self):
        return f"{self.clusters}-alert-state"

    @property
    def heartbeat(self):
        return f"{self.clusters}-heartbeat"

    def _ensure_index(self, index, fields):
        try:
            if not self.client.indices.exists(index=index):
                self.client.indices.create(index=index, body={
                    "settings": self.log_store._settings(),
                    "mappings": {"dynamic": "strict", "properties": fields},
                })
        except Exception as exc:
            if "resource_already_exists_exception" not in str(exc):
                raise StorageError(f"cannot prepare {index}") from exc

    def ensure_ready(self):
        self.log_store.ensure_ready()
        fields = {name: {"type": "keyword"} for name in
                  ("cluster_id", "service", "signature", "log_ids", "trace_ids", "status")}
        fields.update(score={"type": "double"}, first_seen={"type": "date"}, last_seen={"type": "date"})
        self._ensure_index(self.clusters, fields)

        # cluster-history-schema.json: 1 diem/chu ky/cum, KHONG upsert (khac
        # `clusters` o tren) - dung ve xu huong score theo thoi gian.
        evidence_fields = {key: {"type": "date"} for key in ("first_seen", "last_seen")} | EPISODE_HISTORY_FIELDS
        history_fields = {"cluster_id": {"type": "keyword"}, "status": {"type": "keyword"},
                           "score": {"type": "double"}, "recorded_at": {"type": "date"},
                           **evidence_fields}
        self._ensure_index(self.history, history_fields)
        try:
            self.client.indices.put_mapping(index=self.history, body={"properties": evidence_fields})
        except Exception as exc:
            raise StorageError("cannot migrate cluster history timestamps") from exc
        heartbeat_fields = {"last_processed_at": {"type": "date"}, "window_to": {"type": "date"},
                            "cycle_seconds": {"type": "double"},
                            "logs_read": {"type": "long"}, "clusters_out": {"type": "long"}}
        self._ensure_index(self.heartbeat, heartbeat_fields)
        try:
            self.client.indices.put_mapping(index=self.heartbeat, body={"properties": heartbeat_fields})
        except Exception as exc:
            raise StorageError("cannot migrate clustering heartbeat metrics") from exc
        self._ensure_index(self.alert_state, {"sent_at": {"type": "double"}})

    def get_alert_times(self, cluster_ids):
        """Realtime multi-get avoids waiting for a search refresh after delivery."""
        if not cluster_ids:
            return {}
        try:
            response = self.client.mget(index=self.alert_state, body={"ids": cluster_ids})
            if any("error" in doc for doc in response["docs"]):
                raise RuntimeError("Incomplete cooldown read")
            return {doc["_id"]: doc["_source"]["sent_at"]
                    for doc in response["docs"] if doc.get("found")}
        except Exception as exc:
            raise StorageError("cannot read alert cooldowns") from exc

    def write_alert_times(self, cluster_ids, sent_at):
        if not cluster_ids:
            return
        body = []
        for cluster_id in cluster_ids:
            body.extend([{"index": {"_index": self.alert_state, "_id": cluster_id}},
                         {"sent_at": sent_at}])
        try:
            response = self.client.bulk(body=body)
            if response.get("errors"):
                raise RuntimeError("Incomplete cooldown write")
        except Exception as exc:
            raise StorageError("cannot persist alert cooldowns") from exc

    def write_heartbeat(self, processed_at, *, cycle_seconds=None, logs_read=None, clusters_out=None, window_to=None):
        body = {"last_processed_at": processed_at}
        body.update({key: value for key, value in (("cycle_seconds", cycle_seconds),
                    ("logs_read", logs_read), ("clusters_out", clusters_out), ("window_to", window_to)) if value is not None})
        try:
            self.client.index(index=self.heartbeat, id="worker", body=body)
        except Exception as exc:
            raise StorageError("cannot write clustering heartbeat") from exc

    def get_heartbeat(self):
        try:
            response = self.client.get(index=self.heartbeat, id="worker", ignore=[404])
            return response["_source"]["last_processed_at"] if response.get("found") else None
        except Exception as exc:
            raise StorageError("cannot read clustering heartbeat") from exc

    def read_logs(self, start, end):
        scroll_id = None
        try:
            page = self.client.search(index=self.logs, scroll="2m",
                                      ignore_unavailable=True, allow_no_indices=True, body={
                "size": 1000, "sort": ["_doc"],
                "_source": ["timestamp", "level", "service", "message", "trace_id"],
                "query": {"bool": {"filter": [
                    {"range": {"timestamp": {"gte": start, "lt": end}}},
                    {"terms": {"level": ["ERROR", "FATAL"]}},
                ]}},
            })
            while True:
                scroll_id = page.get("_scroll_id", scroll_id)
                if page.get("timed_out") or page.get("_shards", {}).get("failed", 0):
                    raise RuntimeError("Incomplete OpenSearch search; refusing partial baseline")
                hits = page["hits"]["hits"]
                if not hits:
                    break
                for hit in hits:
                    yield {**hit["_source"], "log_id": hit["_id"]}
                if not scroll_id:
                    raise RuntimeError("Search did not return scroll ID")
                page = self.client.scroll(scroll="2m", scroll_id=scroll_id)
        finally:
            if scroll_id:
                self.client.clear_scroll(body={"scroll_id": [scroll_id]})

    def write_cluster(self, record):
        """Upsert the latest window for a stable cluster ID."""
        try:
            self.client.index(index=self.clusters, id=record["cluster_id"],
                              body=record, refresh="wait_for")
        except Exception as exc:
            raise StorageError(f"write_cluster failed: {exc}") from exc

    @staticmethod
    def _history_point(record, recorded_at, evidence_by_id=None):
        point = {name: record[name] for name in ("cluster_id", "score", "status")}
        point.update({name: record[name] for name in ("first_seen", "last_seen") if name in record})
        point["recorded_at"] = recorded_at
        if evidence_by_id is not None:
            log_ids = record.get("log_ids", [])
            refs = [evidence_by_id[log_id] for log_id in log_ids[:EPISODE_SAMPLE_LIMIT] if log_id in evidence_by_id]
            point["evidence_refs"] = refs
            point["evidence_truncated"] = len(refs) < len(log_ids)
        return point

    def write_history(self, record, recorded_at):
        """Append one score point for a cluster at the cycle's window_to."""
        try:
            self.client.index(index=self.history, body=self._history_point(record, recorded_at),
                              refresh="wait_for")
        except Exception as exc:
            raise StorageError(f"write_history failed: {exc}") from exc

    def write_cycle(self, records, recorded_at, *, evidence_by_id=None):
        body = []
        for record in records:
            body.extend(({"index": {"_index": self.clusters, "_id": record["cluster_id"]}}, record,
                         {"index": {"_index": self.history}}, self._history_point(record, recorded_at, evidence_by_id)))
        if not body:
            return
        try:
            response = self.client.bulk(body=body, refresh="wait_for")
            if response.get("errors"):
                raise RuntimeError("Incomplete cycle write")
        except Exception as exc:
            raise StorageError(f"write_cycle failed: {exc}") from exc

    def episode_evidence_points(self, cluster_id, window_from, window_to):
        body = {
            "size": EPISODE_WINDOW_LIMIT + 1,
            "_source": ["evidence_refs", "evidence_truncated", "first_seen", "last_seen", "score", "status"],
            "query": {"bool": {"filter": [
                {"term": {"cluster_id": cluster_id}},
                {"range": {"first_seen": {"lt": window_to}}},
                {"range": {"last_seen": {"gte": window_from}}},
            ]}},
            "sort": [{"recorded_at": {"order": "desc", "unmapped_type": "date"}}],
        }
        try:
            response = self.client.search(index=self.history, body=body, ignore_unavailable=True)
            if response.get("timed_out") or response.get("_shards", {}).get("failed"):
                raise StorageError("incomplete episode evidence search")
            hits = response["hits"]["hits"]
            return [hit["_source"] for hit in hits[:EPISODE_WINDOW_LIMIT]], len(hits) > EPISODE_WINDOW_LIMIT
        except Exception as exc:
            raise StorageError("cannot read episode evidence") from exc

    def delete_history_before(self, cutoff):
        """Delete only history points strictly older than an ISO-8601 cutoff."""
        if not self.history or self.history == "_all" or any(char in self.history for char in "*,?"):
            raise StorageError("history retention requires one explicit index or alias")
        try:
            result = self.client.delete_by_query(
                index=self.history, body={"query": {"range": {"recorded_at": {"lt": cutoff}}}},
                conflicts="proceed", refresh=False,
            )
            if result.get("timed_out") or result.get("failures") or result.get("version_conflicts", 0):
                raise RuntimeError("history retention incomplete")
            return result["deleted"]
        except Exception as exc:
            raise StorageError("cluster history retention failed") from exc

    def list_clusters(self, *, status=None, since=None, limit=100, offset=0):
        """Return records by last_seen descending; since includes that instant."""
        if limit < 1 or offset < 0:
            raise ValueError("limit must be positive and offset nonnegative")
        filters = []
        if status is not None:
            if status not in {"normal", "anomalous", "alerted"}:
                raise ValueError("Invalid cluster status")
            filters.append({"term": {"status": status}})
        if since is not None:
            filters.append({"range": {"last_seen": {"gte": since}}})
        body = {"query": {"bool": {"filter": filters}} if filters else {"match_all": {}},
                "sort": [{"last_seen": "desc"}, {"cluster_id": "asc"}],
                "size": limit, "from": offset}
        try:
            response = self.client.search(index=self.clusters, body=body)
        except Exception as exc:
            raise StorageError(f"list_clusters failed: {exc}") from exc
        return [hit["_source"] for hit in response["hits"]["hits"]]

    def get_cluster(self, cluster_id):
        """Return a ClusterRecord, or None when the ID does not exist."""
        try:
            response = self.client.get(index=self.clusters, id=cluster_id, ignore=[404])
        except Exception as exc:
            raise StorageError(f"get_cluster failed: {exc}") from exc
        return response["_source"] if response.get("found") else None

    def iter_triage_batches(self, *, since, batch_size=100):
        """Pass the full time window without using OpenSearch's offset limit."""
        body = {"query": {"range": {"last_seen": {"gte": since}}},
                "sort": [{"cluster_id": "asc"}], "size": batch_size}
        while True:
            try:
                response = self.client.search(index=self.clusters, body=body)
                if response.get("timed_out") or response.get("_shards", {}).get("failed"):
                    raise StorageError("incomplete cluster search")
                hits = response["hits"]["hits"]
            except Exception as exc:
                raise StorageError("cannot read clusters for triage") from exc
            if hits:
                yield [hit["_source"] for hit in hits]
            if len(hits) < batch_size:
                return
            body["search_after"] = hits[-1]["sort"]

    def list_history(self, cluster_id, *, since=None, limit=100):
        """Return the latest points for one cluster, oldest first (chart order).
        """
        if limit < 1:
            raise ValueError("limit must be positive")
        filters = [{"term": {"cluster_id": cluster_id}}]
        if since is not None:
            filters.append({"range": {"recorded_at": {"gte": since}}})
        body = {"query": {"bool": {"filter": filters}},
                "sort": [{"recorded_at": "desc"}], "size": limit}
        try:
            response = self.client.search(index=self.history, body=body)
        except Exception as exc:
            raise StorageError(f"list_history failed: {exc}") from exc
        return [{field: hit["_source"][field] for field in ("cluster_id", "score", "status", "recorded_at")}
                for hit in reversed(response["hits"]["hits"])]

    @staticmethod
    def _anomaly_query(cluster_id, resolved_at=None):
        filters = [
            {"term": {"cluster_id": cluster_id}},
            {"terms": {"status": ["anomalous", "alerted"]}},
        ]
        if resolved_at is not None:
            filters.append({"range": {"last_seen": {"gt": resolved_at}}})
        return {
            "size": 1,
            "query": {"bool": {"filter": filters}},
            "sort": [{"last_seen": {"order": "asc", "unmapped_type": "date"}}, {"recorded_at": "asc"}],
        }

    def first_anomaly_after(self, cluster_id, resolved_at):
        body = self._anomaly_query(cluster_id, resolved_at)
        try:
            hits = self.client.search(index=self.history, body=body, ignore_unavailable=True)["hits"]["hits"]
            return hits[0]["_source"] if hits else None
        except Exception as exc:
            raise StorageError("cannot read incident recurrence") from exc

    def first_anomalies(self, cutoffs):
        """Batch the evidence lookup; None cutoff checks for any retained anomaly."""
        if not cutoffs:
            return {}
        body = []
        for cluster_id, cutoff in cutoffs.items():
            body.extend([{"index": self.history, "ignore_unavailable": True}, self._anomaly_query(cluster_id, cutoff)])
        try:
            responses = self.client.msearch(body=body)["responses"]
            if len(responses) != len(cutoffs):
                raise StorageError("missing incident history responses")
            evidence = {}
            for cluster_id, result in zip(cutoffs, responses):
                if result.get("error") or result.get("timed_out") or result.get("_shards", {}).get("failed"):
                    raise StorageError("incomplete incident history")
                hits = result["hits"]["hits"]
                if hits:
                    evidence[cluster_id] = hits[0]["_source"]
            return evidence
        except Exception as exc:
            raise StorageError("cannot read incident evidence batch") from exc

    def close(self):
        self.client.close()
