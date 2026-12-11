import { useState } from "react";
import type { ClusterStatus, TriageMode, TriageSort, TriageSortField } from "@/lib/api";
import { useClusterTriagePage } from "@/lib/queries";

const PAGE_SIZE = 25;

export function useClusterTriage({ since, status, service, enabled, autoRefreshMs }: {
  since: string;
  status: ClusterStatus | "all";
  service: string;
  enabled: boolean;
  autoRefreshMs: number | false;
}) {
  const [mode, setMode] = useState<TriageMode>("needs_attention");
  const [sort, setSort] = useState<TriageSort>();
  const scope = JSON.stringify([mode, sort, since, status, service]);
  const [page, setPage] = useState({ scope, offset: 0 });
  const offset = page.scope === scope ? page.offset : 0;
  if (page.scope !== scope) setPage({ scope, offset: 0 });

  const query = useClusterTriagePage({
    mode, since, sort, status: status === "all" ? undefined : status,
    service: service === "all" ? undefined : service, limit: PAGE_SIZE, offset,
  }, enabled, autoRefreshMs);
  const total = query.data?.total ?? 0;
  const lastOffset = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1) * PAGE_SIZE;
  if (enabled && query.data && !query.isPlaceholderData && offset > lastOffset) setPage({ scope, offset: lastOffset });

  function selectMode(next: TriageMode) {
    if (next === mode) return;
    setMode(next);
    setSort(undefined);
  }

  function selectSort(field: TriageSortField) {
    const defaultField = mode === "all" ? "score" : mode === "needs_attention" ? "last_seen" : undefined;
    const current = sort ?? { field: defaultField, direction: "desc" };
    setSort({ field, direction: current.field === field && current.direction === "desc" ? "asc" : "desc" });
  }

  return {
    ...query, mode, selectMode, sort, selectSort, offset, listKey: offset + ":" + scope, pageSize: PAGE_SIZE,
    changePage: (delta: number) => setPage({ scope, offset: Math.min(lastOffset, Math.max(0, offset + delta * PAGE_SIZE)) }),
  };
}
