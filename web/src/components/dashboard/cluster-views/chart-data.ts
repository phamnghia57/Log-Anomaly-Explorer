import { serviceOf, UNKNOWN_SERVICE } from "../facet-filters";
import type { DashboardCluster } from "./types";

export function buildHeatmap(clusters: readonly DashboardCluster[]) {
  const patterns = new Set<string>();
  const services = new Map<string, Map<string, DashboardCluster>>();
  const others = new Map<string, DashboardCluster[]>();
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
    if (!current) {
      cells.set(pattern, cluster);
    } else {
      const [winner, other] = compareHeatmapClusters(cluster, current) > 0 ? [cluster, current] : [current, cluster];
      cells.set(pattern, winner);
      const remaining = others.get(current.cluster_id) ?? [];
      remaining.push(other);
      others.delete(current.cluster_id);
      others.set(winner.cluster_id, remaining);
    }
  }

  return {
    patterns: [...patterns].sort((a, b) => a.localeCompare(b)),
    rows: [...services].sort(([a], [b]) => a.localeCompare(b)).map(([service, cells]) => ({ service, cells })),
    others, omitted,
  };
}

function compareHeatmapClusters(a: DashboardCluster, b: DashboardCluster) {
  // Mỗi ô lấy cụm có score cao nhất. Khi bằng điểm, ưu tiên cụm mới hơn.
  return a.score - b.score
    || timestampOrOldest(a.last_seen) - timestampOrOldest(b.last_seen)
    || b.cluster_id.localeCompare(a.cluster_id);
}

export const RADAR_GEOMETRY = { center: 200, inner: 32, outer: 168, focusPadding: 3, focusStrokeWidth: 1.5 };

export function radarPosition(angle: number, distance: number) {
  return {
    x: RADAR_GEOMETRY.center + Math.cos(angle) * distance,
    y: RADAR_GEOMETRY.center + Math.sin(angle) * distance,
  };
}

type RadarPosition = ReturnType<typeof radarPosition>;

function clipToNearerSide(polygon: RadarPosition[], dx: number, dy: number, limit: number) {
  const clipped: RadarPosition[] = [];
  let from = polygon[polygon.length - 1];
  let fromSide = from.x * dx + from.y * dy - limit;
  for (const to of polygon) {
    const toSide = to.x * dx + to.y * dy - limit;
    if ((fromSide <= 0) !== (toSide <= 0)) {
      const fraction = fromSide / (fromSide - toSide);
      clipped.push({ x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction });
    }
    if (toSide <= 0) clipped.push(to);
    from = to;
    fromSide = toSide;
  }
  return clipped;
}

function radarPointClip(point: RadarPosition, radius: number, points: readonly RadarPosition[]) {
  let polygon: RadarPosition[] | undefined;
  for (const neighbor of points) {
    const dx = neighbor.x - point.x;
    const dy = neighbor.y - point.y;
    const distanceSquared = dx * dx + dy * dy;
    if (distanceSquared === 0 || distanceSquared >= (2 * radius) ** 2) continue;

    // The perpendicular bisector keeps each marker on the side nearest its center.
    polygon = clipToNearerSide(polygon ?? [
      { x: -radius, y: -radius }, { x: radius, y: -radius },
      { x: radius, y: radius }, { x: -radius, y: radius },
    ], dx, dy, distanceSquared / 2);
  }
  return polygon?.map(({ x, y }) => `${point.x + x},${point.y + y}`).join(" ");
}

function timestampOrOldest(value: string): number {
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : -Infinity;
}

export function buildRadar(clusters: readonly DashboardCluster[]) {
  let maxScore = 0;
  let maxLogs = 0;
  const rows = clusters.map((cluster) => {
    const logs = cluster.logs_total ?? cluster.log_ids?.length;
    return {
      cluster,
      service: serviceOf(cluster).trim() || UNKNOWN_SERVICE,
      logCount: typeof logs === "number" && Number.isFinite(logs) && logs >= 0 ? logs : undefined,
      seenAt: timestampOrOldest(cluster.last_seen),
    };
  }).sort((a, b) => b.seenAt - a.seenAt || a.cluster.cluster_id.localeCompare(b.cluster.cluster_id));
  const clustersByService = new Map<string, typeof rows>();
  for (const row of rows) {
    const { cluster, logCount, service } = row;
    if (!Number.isFinite(cluster.score) || cluster.score < 0) continue;
    maxScore = Math.max(maxScore, cluster.score);
    maxLogs = Math.max(maxLogs, logCount ?? 0);
    const members = clustersByService.get(service);
    if (members) {
      members.push(row);
    } else {
      clustersByService.set(service, [row]);
    }
  }

  const services = [...clustersByService].sort(([a], [b]) => a.localeCompare(b));
  const sector = (2 * Math.PI) / Math.max(services.length, 1);
  const groups = services.map(([service], index) => {
    const start = -Math.PI / 2 + index * sector;
    return { service, number: index + 1, start, middle: start + sector / 2 };
  });

  const points = services.flatMap(([, members], groupIndex) => members.map((row, index) => {
    // Chia đều góc trong từng service để các cụm cùng score không nằm trùng một vị trí.
    const angle = groups[groupIndex].start + sector * (index + 0.5) / members.length;
    const fraction = maxScore > 0 ? row.cluster.score / maxScore : 0;
    const distance = RADAR_GEOMETRY.inner + (RADAR_GEOMETRY.outer - RADAR_GEOMETRY.inner) * fraction;
    // Lấy căn bậc hai để chênh lệch số log không làm chấm lớn lấn át các chấm khác.
    const dotRadius = 4 + (maxLogs > 0 ? Math.sqrt((row.logCount ?? 0) / maxLogs) * 6 : 0);
    return { ...row, ...radarPosition(angle, distance), dotRadius };
  }));

  const pointsWithTargets = points.map((point) => {
    const focusRadius = point.dotRadius + RADAR_GEOMETRY.focusPadding;
    const hitRadius = Math.max(focusRadius, 10);
    const clipRadius = Math.max(hitRadius, focusRadius + RADAR_GEOMETRY.focusStrokeWidth / 2);
    return { ...point, hitRadius, focusRadius, pointClip: radarPointClip(point, clipRadius, points) };
  });

  return { groups, points: pointsWithTargets, rows, maxScore };
}
