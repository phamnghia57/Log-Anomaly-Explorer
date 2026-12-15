import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { ClusterStatus, TriageMode, TriageSort, TriageSortField, WorkFilter } from "@/lib/api";
import { useClusterTriagePage } from "@/lib/queries";
import type { ClusterView } from "./types";

const BATCH_SIZE = 100;
const TABLE_SIZE = 25;

export const workLabels = {
  all: "Tất cả công việc", unassigned: "Chưa phân công", pending: "Chờ tiếp nhận",
  in_progress: "Đang xử lý", mine: "Của tôi", pending_mine: "Chờ tôi nhận",
} satisfies Record<WorkFilter, string>;

export function useClusterTriage({ since, status, service, view, autoRefreshMs }: {
  since: string;
  status: ClusterStatus | "all";
  service: string;
  view: ClusterView;
  autoRefreshMs: number | false;
}) {
  const [params, setParams] = useSearchParams();
  const requested = params.get("mode");
  const mode: TriageMode = requested === "all" || requested === "resolved" ? requested : "needs_attention";
  const active = mode === "needs_attention";
  const filter = params.get("work");
  const work = active && filter && Object.hasOwn(workLabels, filter) ? filter as WorkFilter : "all";
  const assignee = active ? params.get("assignee") || undefined : undefined;
  const [sort, setSort] = useState<TriageSort>();
  const scope = JSON.stringify([mode, work, assignee, sort, since, status, service]);
  const [page, setPage] = useState({ scope, offset: 0 });
  if (page.scope !== scope) setPage({ scope, offset: 0 });
  const position = page.scope === scope ? page.offset : 0;
  const batch = Math.floor(position / BATCH_SIZE) * BATCH_SIZE;
  const pageSize = view === "table" ? TABLE_SIZE : BATCH_SIZE;
  const offset = view === "table" ? position : batch;

  const query = useClusterTriagePage({
    mode, since, work: work === "all" ? undefined : work, assignee, sort,
    status: status === "all" ? undefined : status,
    service: service === "all" ? undefined : service, limit: BATCH_SIZE, offset: batch,
  }, true, autoRefreshMs);
  const total = query.data?.total ?? 0;
  const lastOffset = Math.max(0, Math.ceil(total / pageSize) - 1) * pageSize;
  if (query.data && !query.isPlaceholderData && position >= Math.max(1, total)) setPage({ scope, offset: lastOffset });
  const rows = query.isPlaceholderData || query.isError ? undefined : query.data?.clusters;
  const clusters = useMemo(() => rows?.slice(offset - batch, offset - batch + pageSize) ?? [],
    [rows, offset, batch, pageSize]);

  function selectFilters(next: TriageMode, nextWork: WorkFilter = "all", owner?: string) {
    const url = new URLSearchParams(params);
    url.set("mode", next);
    if (nextWork === "all") url.delete("work");
    else url.set("work", nextWork);
    if (owner) url.set("assignee", owner);
    else url.delete("assignee");
    if (next !== mode) setSort(undefined);
    setParams(url, { preventScrollReset: true });
  }

  function selectSort(field: TriageSortField) {
    const defaultField = mode === "all" ? "score" : mode === "needs_attention" ? "last_seen" : undefined;
    const current = sort ?? { field: defaultField, direction: "desc" };
    setSort({ field, direction: current.field === field && current.direction === "desc" ? "asc" : "desc" });
  }

  return {
    ...query, mode, work, assignee, selectFilters, sort, selectSort, offset, clusters,
    table: view === "table", listKey: batch + ":" + scope, pageSize,
    changePage: (delta: number) => setPage({ scope, offset: Math.min(lastOffset, Math.max(0, offset + delta * pageSize)) }),
  };
}
