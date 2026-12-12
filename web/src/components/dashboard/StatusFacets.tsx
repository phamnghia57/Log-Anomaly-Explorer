import { useMemo } from "react";
import type { ClusterRecord, ClusterStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

const FACETS: { value: ClusterStatus | "all"; label: string }[] = [
  { value: "all", label: "Tất cả" },
  { value: "alerted", label: "Alerted" },
  { value: "anomalous", label: "Anomalous" },
  { value: "normal", label: "Normal" },
];

export function StatusFacets({
  clusters, counts, value, onChange,
}: {
  clusters?: ClusterRecord[];
  counts?: Partial<Record<ClusterStatus, number>>;
  value: ClusterStatus | "all";
  onChange: (status: ClusterStatus | "all") => void;
}) {
  const byStatus = useMemo(() => {
    if (counts) return { ...counts, all: Object.values(counts).reduce((total, count) => total + count, 0) };
    const result: Partial<Record<ClusterStatus | "all", number>> = { all: clusters?.length ?? 0 };
    for (const c of clusters ?? []) result[c.status] = (result[c.status] ?? 0) + 1;
    return result;
  }, [clusters, counts]);

  return (
    <nav className="space-y-1" aria-label="Lọc theo trạng thái">
      <p className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Trạng thái
      </p>
      {FACETS.map((f) => (
        <button
          key={f.value}
          type="button"
          onClick={() => onChange(f.value)}
          className={cn(
            "flex w-full items-center justify-between rounded-md px-2 py-1.5 text-sm transition-colors",
            value === f.value
              ? "bg-accent font-medium text-accent-foreground"
              : "text-muted-foreground hover:bg-accent/50",
          )}
        >
          <span>{f.label}</span>
          <span className="tabular-nums">{byStatus[f.value] ?? 0}</span>
        </button>
      ))}
    </nav>
  );
}
