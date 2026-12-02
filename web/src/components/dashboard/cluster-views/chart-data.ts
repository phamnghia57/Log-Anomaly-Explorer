import type { DashboardCluster } from "./types";

export function buildHeatmap(clusters: readonly DashboardCluster[]) {
  const patterns = new Set<string>();
  const services = new Map<string, Map<string, DashboardCluster>>();
  let omitted = 0;
  for (const cluster of clusters) {
    const service = cluster.service?.trim();
    const pattern = cluster.signature?.trim();
    if (!service || !pattern || !Number.isFinite(cluster.score)
        || !["normal", "anomalous", "alerted"].includes(cluster.status)) {
      omitted++;
      continue;
    }

    patterns.add(pattern);
    let cells = services.get(service);
    if (!cells) {
      cells = new Map();
      services.set(service, cells);
    }
    const current = cells.get(pattern);
    if (!current || compareHeatmapClusters(cluster, current) > 0) cells.set(pattern, cluster);
  }

  return {
    patterns: [...patterns].sort((a, b) => a.localeCompare(b)),
    rows: [...services].sort(([a], [b]) => a.localeCompare(b)).map(([service, cells]) => ({ service, cells })),
    omitted,
  };
}

function compareHeatmapClusters(a: DashboardCluster, b: DashboardCluster) {
  // Mỗi ô lấy cụm có score cao nhất. Khi bằng điểm, ưu tiên cụm mới hơn.
  return a.score - b.score
    || timestampOrOldest(a.last_seen) - timestampOrOldest(b.last_seen)
    || b.cluster_id.localeCompare(a.cluster_id);
}

function timestampOrOldest(value: string): number {
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : -Infinity;
}
