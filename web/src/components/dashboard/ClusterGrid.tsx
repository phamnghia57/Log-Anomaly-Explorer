import { useState } from "react";
import type { ClusterRecord } from "@/lib/api";
import { ClusterCard } from "./ClusterCard";

export function ClusterGrid({ clusters }: { clusters: ClusterRecord[] }) {
  const [sort, setSort] = useState("score");
  if (clusters.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
        Không có cụm nào khớp bộ lọc.
      </div>
    );
  }

  const sorted = [...clusters].sort((a, b) => {
    const difference = sort === "recent" ? Date.parse(b.last_seen) - Date.parse(a.last_seen) : sort === "logs" ? (b.logs_total ?? b.log_ids?.length ?? 0) - (a.logs_total ?? a.log_ids?.length ?? 0) : b.score - a.score;
    return difference || a.cluster_id.localeCompare(b.cluster_id);
  });

  return (
    <div>
      <label className="mb-3 flex items-center gap-2 text-sm">S?p x?p theo <select className="rounded-md border bg-background p-1" value={sort} onChange={(event) => setSort(event.target.value)}><option value="score">Anomaly score</option><option value="recent">M?i nh?t</option><option value="logs">S? log</option></select></label>
      <div className="cluster-card-grid min-w-0">
      {sorted.map((c) => (
        <ClusterCard key={c.cluster_id} cluster={c} />
      ))}
      </div>
    </div>
  );
}
