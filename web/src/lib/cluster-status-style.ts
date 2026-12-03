import type { ClusterStatus } from "./api";

export const CLUSTER_STATUS_LABELS: Record<ClusterStatus, string> = {
  normal: "Normal",
  anomalous: "Anomalous",
  alerted: "Alerted",
};

export const CLUSTER_STATUS_STYLES: Record<ClusterStatus, string> = {
  normal: "bg-muted text-muted-foreground",
  anomalous: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  alerted: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300",
};
