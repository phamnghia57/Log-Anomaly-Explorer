import { ClusterCard } from "../ClusterCard";
import type { ClusterViewProps } from "./types";

export function ClusterCardView({ clusters, onSelect }: ClusterViewProps) {
  return (
    <div className="cluster-card-grid min-w-0">
      {clusters.map((cluster) => (
        <ClusterCard key={cluster.cluster_id} cluster={cluster} onSelect={onSelect} />
      ))}
    </div>
  );
}
