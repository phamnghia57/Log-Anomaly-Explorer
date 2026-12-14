import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ClusterRecord, ClusterStatus, TriageMode } from "@/lib/api";
import { CLUSTER_HISTORY_QUERY_KEY, clusterHistoryOptions } from "@/lib/queries";
import { ServiceFacets } from "./ServiceFacets";
import { StatusFacets } from "./StatusFacets";
import type { CrossFiltered } from "./facet-filters";
import { ClusterCardView } from "./cluster-views/ClusterCardView";
import { ClusterDetailSheet } from "./cluster-views/ClusterDetailSheet";
import { ClusterHeatmapView } from "./cluster-views/ClusterHeatmapView";
import { ClusterTableView } from "./cluster-views/ClusterTableView";
import type { ClusterView, ClusterViewProps } from "./cluster-views/types";
import type { useClusterTriage } from "./cluster-views/use-cluster-triage";
import { useVisibleHistoryIds } from "./cluster-views/use-visible-history-ids";

const ClusterRadarView = lazy(() =>
  import("./cluster-views/ClusterRadarView").then((m) => ({ default: m.ClusterRadarView })),
);

const views = [
  { value: "card", label: "Card", Component: ClusterCardView },
  { value: "table", label: "Table", Component: null },
  { value: "heatmap", label: "Heatmap", Component: ClusterHeatmapView },
  { value: "radar", label: "Radar", Component: ClusterRadarView },
] satisfies { value: ClusterView; label: string; Component: ComponentType<ClusterViewProps> | null }[];

type Triage = ReturnType<typeof useClusterTriage>;
const triageModes: { value: TriageMode; label: string }[] = [
  { value: "needs_attention", label: "Cần xử lý" },
  { value: "resolved", label: "Đã đóng" },
  { value: "all", label: "Tất cả" },
];

function TriageTable({ triage, clusters, onSelect }: ClusterViewProps & { triage: Triage }) {
  const pending = triage.isPending || triage.isPlaceholderData;
  const total = triage.data?.total ?? 0;
  const emptyLabel = triage.mode === "needs_attention" ? "Không có sự cố cần xử lý khớp bộ lọc."
    : triage.mode === "resolved" ? "Không có sự cố đã đóng khớp bộ lọc." : "Không có cụm nào khớp bộ lọc.";

  return (
    <div className="space-y-3">
      <div role="group" aria-label="Trạng thái xử lý" className="flex flex-wrap gap-1">
        {triageModes.map(({ value, label }) => (
          <Button key={value} type="button" size="sm" variant={triage.mode === value ? "secondary" : "ghost"}
            aria-pressed={triage.mode === value} onClick={() => triage.selectMode(value)}>{label}</Button>
        ))}
      </div>
      {triage.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
          <span>Danh sách xử lý chưa khả dụng.</span>
          <Button type="button" size="sm" variant="outline" disabled={triage.isFetching}
            onClick={() => void triage.refetch()}>Thử lại</Button>
        </div>
      ) : pending ? <Skeleton className="h-36" aria-busy="true" /> : (
        <>
          {triage.data?.incident_available === false && (
            <p role="status" className="text-sm text-muted-foreground">Trạng thái xử lý chưa khả dụng.</p>
          )}
          {clusters.length ? (
            <ClusterTableView clusters={clusters} onSelect={onSelect} mode={triage.mode}
              sort={triage.sort} onSort={triage.selectSort} incidentAvailable={triage.data?.incident_available === true} />
          ) : <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">{emptyLabel}</p>}
        </>
      )}
      {total > triage.pageSize && (
        <nav aria-label="Phân trang cụm" className="flex flex-wrap items-center justify-end gap-2 text-sm">
          <span className="me-2 tabular-nums text-muted-foreground">
            Trang {Math.floor(triage.offset / triage.pageSize) + 1} / {Math.ceil(total / triage.pageSize)}
          </span>
          <Button type="button" size="sm" variant="outline" disabled={pending || triage.isError || triage.offset === 0}
            onClick={() => triage.changePage(-1)}>Trang trước</Button>
          <Button type="button" size="sm" variant="outline" disabled={pending || triage.isError || triage.offset + triage.pageSize >= total}
            onClick={() => triage.changePage(1)}>Trang sau</Button>
        </nav>
      )}
    </div>
  );
}

export function ClusterViewsSection({ facets, status, service, onStatusChange, onServiceChange, since, listUpdatedAt, isLoading, view, selectView, triage }: {
  facets?: CrossFiltered;
  status: ClusterStatus | "all";
  service: string;
  onStatusChange: (status: ClusterStatus | "all") => void;
  onServiceChange: (service: string) => void;
  since: string;
  listUpdatedAt: number;
  isLoading: boolean;
  view: ClusterView;
  selectView: (view: string) => void;
  triage: Triage;
}) {
  const [selection, setSelection] = useState<ClusterRecord>();
  const section = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLElement | SVGElement | null>(null);
  const queryClient = useQueryClient();
  const lastList = useRef<{ since: string; key: string; updatedAt: number }>(undefined);
  const pendingHistoryIds = useRef(new Set<string>());
  const tableActive = view === "table";
  const tableReady = !triage.isPlaceholderData && !triage.isError && Boolean(triage.data);
  const tableRows = tableReady ? triage.data?.clusters : undefined;
  const activeListKey = tableActive ? triage.listKey : "clusters";
  const activeListUpdatedAt = tableActive ? triage.dataUpdatedAt : listUpdatedAt;
  const filtered = facets?.grid;
  const sorted = useMemo(() => tableActive ? (tableRows ?? []) : [...(filtered ?? [])].sort((a, b) =>
    b.score - a.score || Date.parse(b.last_seen) - Date.parse(a.last_seen) || a.cluster_id.localeCompare(b.cluster_id),
  ), [filtered, tableActive, tableRows]);

  const selected = selection && ((tableActive ? tableReady : facets)
    ? sorted.find((cluster) => cluster.cluster_id === selection.cluster_id) : selection);
  if (selected !== selection) setSelection(selected);

  const visibleIds = useVisibleHistoryIds(section, view, sorted, tableActive ? !tableReady : isLoading);
  const selectedId = selected?.cluster_id;
  const historyIds = useMemo(() => {
    const visible = new Set(visibleIds);
    const ids = new Set(sorted.filter((cluster) => visible.has(cluster.cluster_id)).map((cluster) => cluster.cluster_id));
    if (selectedId !== undefined) ids.add(selectedId);
    return [...ids];
  }, [selectedId, sorted, visibleIds]);

  const histories = useQueries({
    queries: historyIds.map(clusterHistoryOptions),
    combine: (results) => results.map((result) => ({
      data: result.data, isPending: result.isPending, isFetching: result.isFetching,
      isError: result.isError, refetch: result.refetch, fetchStatus: result.fetchStatus,
      dataUpdatedAt: result.dataUpdatedAt, errorUpdatedAt: result.errorUpdatedAt,
    })),
  });
  const historyById = useMemo(() => new Map(historyIds.map((id, index) => [id, histories[index]])), [historyIds, histories]);
  const windowStart = Date.parse(since);
  const clusters = useMemo(() => {
    return sorted.map((cluster) => ({
      ...cluster,
      history: historyById.get(cluster.cluster_id)?.data?.points.filter((point) => Date.parse(point.recorded_at) >= windowStart),
    }));
  }, [sorted, historyById, windowStart]);
  const selectedHistory = selected && historyById.get(selected.cluster_id);
  const preview = selected && {
    ...selected, history: selectedHistory?.data?.points.filter((point) => Date.parse(point.recorded_at) >= windowStart),
  };

  useEffect(() => {
    const pending = pendingHistoryIds.current;
    const currentIds = new Set(historyIds);
    for (const id of pending) {
      if (currentIds.has(id)) continue;
      pending.delete(id);
      const { queryKey } = clusterHistoryOptions(id);
      void queryClient.invalidateQueries({ queryKey, exact: true, refetchType: "none" });
    }

    if (activeListUpdatedAt) {
      const previous = lastList.current;
      lastList.current = { since, key: activeListKey, updatedAt: activeListUpdatedAt };
      if (previous && (previous.since !== since
          || (previous.key === activeListKey && previous.updatedAt !== activeListUpdatedAt))) {
        historyIds.forEach((id) => pending.add(id));
        void queryClient.invalidateQueries({ queryKey: CLUSTER_HISTORY_QUERY_KEY, refetchType: "none" });
      }
    }

    // Let a slow request update the chart before starting its queued follow-up.
    for (const [index, id] of historyIds.entries()) {
      if (!pending.has(id) || histories[index]?.fetchStatus !== "idle") continue;
      const { queryKey } = clusterHistoryOptions(id);
      if (queryClient.getQueryState(queryKey)?.fetchStatus !== "idle") continue;
      pending.delete(id);
      void queryClient.refetchQueries({ queryKey, exact: true, type: "active" }, { cancelRefetch: false });
    }
  }, [histories, historyIds, activeListKey, activeListUpdatedAt, queryClient, since]);

  function openCluster(id: string, opener: HTMLElement | SVGElement) {
    const cluster = sorted.find((item) => item.cluster_id === id);
    if (!cluster) return;
    trigger.current = opener;
    setSelection(cluster);
  }

  function restoreFocus() {
    const activeTab = section.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    const opener = trigger.current;
    const activePanel = opener?.closest('[role="tabpanel"][data-state="active"]');
    (activePanel && section.current?.contains(activePanel) ? opener : activeTab)?.focus();
    trigger.current = null;
  }

  return (
    <section ref={section} aria-labelledby="cluster-views-heading">
      <Tabs value={view} onValueChange={selectView} activationMode="manual">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="cluster-views-heading" className="text-sm font-semibold text-muted-foreground">Cụm bất thường</h2>
          <TabsList aria-label="Cách hiển thị cụm">
            {views.map(({ value, label }) => <TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}
          </TabsList>
        </div>
        <div className={`grid min-w-0 gap-4 ${tableActive ? "lg:grid-cols-[9rem_minmax(0,1fr)]" : "lg:grid-cols-[180px_minmax(0,1fr)]"}`}>
          <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
            {tableActive ? (
              <>
                <StatusFacets counts={triage.data?.detection_counts} value={status} onChange={onStatusChange} />
                <ServiceFacets counts={triage.data?.service_counts} value={service} onChange={onServiceChange} />
              </>
            ) : facets && (
              <>
                <StatusFacets clusters={facets.forStatusFacets} value={status} onChange={onStatusChange} />
                <ServiceFacets clusters={facets.forServiceFacets} value={service} onChange={onServiceChange} />
              </>
            )}
          </aside>

          <div className="min-w-0">
            {views.map(({ value, Component }) => (
              <TabsContent key={value} value={value} className="min-w-0">
                {!Component ? <TriageTable triage={triage} clusters={clusters} onSelect={openCluster} /> : isLoading ? (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
                    {Array.from({ length: 3 }, (_, index) => <Skeleton key={index} className="h-36" />)}
                  </div>
                ) : facets && (clusters.length ? (
                  <Suspense fallback={<Skeleton className="h-40" />}>
                    <Component clusters={clusters} onSelect={openCluster} />
                  </Suspense>
                ) : (
                  <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
                    Không có cụm nào khớp bộ lọc.
                  </p>
                ))}
              </TabsContent>
            ))}
          </div>
        </div>
      </Tabs>
      <ClusterDetailSheet cluster={preview} historyQuery={selectedHistory}
        onClose={() => setSelection(undefined)} onRestoreFocus={restoreFocus} />
    </section>
  );
}
