import type { ClusterRecord, IncidentEpisode, IncidentHandling } from "../src/lib/api";

export const triagePath = /\/api\/clusters\/triage(?:\?.*)?$/;

export function triageResponse(clusters: ClusterRecord[], params: URLSearchParams,
  incidents = new Map<string, IncidentEpisode>(), incidentAvailable = true) {
  const mode = params.get("mode");
  const rows = clusters
    .filter((cluster) => cluster.last_seen >= (params.get("since") ?? ""))
    .map((cluster) => {
      const episode = incidents.get(cluster.cluster_id);
      const handling: IncidentHandling | null = !incidentAvailable ? null : episode
        ? { episode_id: episode.episode_id, status: episode.status, resolved_at: episode.resolved_at ?? null }
        : cluster.status === "normal" ? null : { episode_id: cluster.cluster_id + ":1", status: "open", resolved_at: null };
      return { ...cluster, handling };
    })
    .filter(({ handling }) => mode === "all" || (mode === "resolved"
      ? handling?.status === "resolved" : handling && handling.status !== "resolved"));
  const detectionCounts: Record<string, number> = {};
  const serviceCounts: Record<string, number> = {};
  const matching = rows.filter((row) => {
    const service = row.service || "unknown";
    const statusMatches = !params.has("status") || row.status === params.get("status");
    const serviceMatches = !params.has("service") || service === params.get("service");
    if (statusMatches) serviceCounts[service] = (serviceCounts[service] ?? 0) + 1;
    if (serviceMatches) detectionCounts[row.status] = (detectionCounts[row.status] ?? 0) + 1;
    return statusMatches && serviceMatches;
  });
  const field = params.get("sort") ?? (mode === "all" ? "score" : mode === "resolved" ? "resolved_at" : "last_seen");
  const value = (row: typeof rows[number]) => field === "score" ? row.score
    : field === "logs" ? row.logs_total ?? row.log_ids?.length ?? 0
    : Date.parse(field === "resolved_at" ? row.handling?.resolved_at ?? "" : row.last_seen);
  matching.sort((a, b) => {
    const priority = mode === "needs_attention"
      ? Number(a.handling?.status !== "open") - Number(b.handling?.status !== "open") : 0;
    return priority || (params.get("direction") === "asc" ? 1 : -1) * (value(a) - value(b))
      || a.cluster_id.localeCompare(b.cluster_id);
  });
  const offset = Number(params.get("offset") ?? 0);
  return {
    total: matching.length, clusters: matching.slice(offset, offset + Number(params.get("limit") ?? 25)),
    detection_counts: detectionCounts, service_counts: serviceCounts, incident_available: incidentAvailable,
  };
}
