import type { ClusterHistoryPoint, ClusterRecord, IncidentHandling } from "@/lib/api";

export type ClusterView = "card" | "table" | "heatmap" | "radar";

export type DashboardCluster = ClusterRecord & {
  history?: readonly ClusterHistoryPoint[];
  incidentAvailable?: boolean;
  handling?: IncidentHandling | null;
};

export interface ClusterViewProps {
  clusters: readonly DashboardCluster[];
  onSelect: (clusterId: string, trigger: HTMLElement | SVGElement) => void;
}

export const CLUSTER_STATUS_ACCENT: Record<ClusterRecord["status"], string> = {
  normal: "border-l-muted-foreground/30",
  anomalous: "border-l-amber-400",
  alerted: "border-l-red-500",
};

export function clusterLogCount(cluster: ClusterRecord): number {
  return cluster.logs_total ?? cluster.log_ids?.length ?? 0;
}
