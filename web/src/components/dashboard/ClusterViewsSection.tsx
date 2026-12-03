import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ClusterRecord, ClusterStatus } from "@/lib/api";
import { CLUSTER_HISTORY_QUERY_KEY, clusterHistoryOptions } from "@/lib/queries";
import { ServiceFacets } from "./ServiceFacets";
import { StatusFacets } from "./StatusFacets";
import type { CrossFiltered } from "./facet-filters";
import { ClusterCardView } from "./cluster-views/ClusterCardView";
import { ClusterDetailSheet } from "./cluster-views/ClusterDetailSheet";
import { ClusterHeatmapView } from "./cluster-views/ClusterHeatmapView";
import { ClusterTableView } from "./cluster-views/ClusterTableView";
import type { ClusterView, ClusterViewProps } from "./cluster-views/types";
import { useClusterView } from "./cluster-views/use-cluster-view";
import { useVisibleHistoryIds } from "./cluster-views/use-visible-history-ids";

const ClusterRadarView = lazy(() =>
  import("./cluster-views/ClusterRadarView").then((m) => ({ default: m.ClusterRadarView })),
);

const views = [
  { value: "card", label: "Card", Component: ClusterCardView },
  { value: "table", label: "Table", Component: ClusterTableView },
  { value: "heatmap", label: "Heatmap", Component: ClusterHeatmapView },
  { value: "radar", label: "Radar", Component: ClusterRadarView },
] satisfies { value: ClusterView; label: string; Component: ComponentType<ClusterViewProps> }[];

export function ClusterViewsSection({ facets, status, service, onStatusChange, onServiceChange, since, listUpdatedAt, isLoading }: {
  facets?: CrossFiltered;
  status: ClusterStatus | "all";
  service: string;
  onStatusChange: (status: ClusterStatus | "all") => void;
  onServiceChange: (service: string) => void;
  since: string;
  listUpdatedAt: number;
  isLoading: boolean;
}) {
  const { view, selectView } = useClusterView();
  const [selection, setSelection] = useState<ClusterRecord>();
  const section = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLElement | SVGElement | null>(null);
  const queryClient = useQueryClient();
  const lastList = useRef<{ since: string; updatedAt: number }>(undefined);
  const pendingHistoryIds = useRef(new Set<string>());
  const filtered = facets?.grid;
  const sorted = useMemo(() => [...(filtered ?? [])].sort((a, b) =>
    b.score - a.score || Date.parse(b.last_seen) - Date.parse(a.last_seen) || a.cluster_id.localeCompare(b.cluster_id),
  ), [filtered]);

  const selected = selection && (facets ? sorted.find((cluster) => cluster.cluster_id === selection.cluster_id) : selection);
  if (selected !== selection) setSelection(selected);

  const visibleIds = useVisibleHistoryIds(section, view, sorted, isLoading);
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

    if (listUpdatedAt) {
      const previous = lastList.current;
      lastList.current = { since, updatedAt: listUpdatedAt };
      if (previous && (previous.since !== since || previous.updatedAt !== listUpdatedAt)) {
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
  }, [histories, historyIds, listUpdatedAt, queryClient, since]);

  function openCluster(id: string) {
    const cluster = sorted.find((item) => item.cluster_id === id);
    if (!cluster) return;
    const active = document.activeElement;
    trigger.current = (active instanceof HTMLElement || active instanceof SVGElement)
      && active.closest('[role="tabpanel"]') ? active : null;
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
        <div className="grid min-w-0 gap-4 lg:grid-cols-[180px_minmax(0,1fr)]">
          <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
            {facets && <StatusFacets clusters={facets.forStatusFacets} value={status} onChange={onStatusChange} />}
            {facets && <ServiceFacets clusters={facets.forServiceFacets} value={service} onChange={onServiceChange} />}
          </aside>

          <div className="min-w-0">
            {views.map(({ value, Component }) => (
              <TabsContent key={value} value={value} className="min-w-0">
                {isLoading ? (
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
