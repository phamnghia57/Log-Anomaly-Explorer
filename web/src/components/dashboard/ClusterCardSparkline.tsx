import type { ClusterHistoryPoint } from "@/lib/api";
import { ClusterHistoryChart } from "@/components/ClusterHistoryChart";

export function ClusterCardSparkline({ points }: { points: readonly ClusterHistoryPoint[] }) {
  return <ClusterHistoryChart points={points} compact />;
}
