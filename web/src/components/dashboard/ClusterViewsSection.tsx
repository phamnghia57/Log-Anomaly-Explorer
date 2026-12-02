import { lazy, Suspense, useMemo, useRef, useState, type ComponentType } from "react";
import { useQueries } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ClusterStatus } from "@/lib/api";
import { clusterHistoryOptions } from "@/lib/queries";
import { ServiceFacets } from "./ServiceFacets";
import { StatusFacets } from "./StatusFacets";
import type { CrossFiltered } from "./facet-filters";
import { ClusterCardView } from "./cluster-views/ClusterCardView";
import { ClusterDetailSheet } from "./cluster-views/ClusterDetailSheet";
import { ClusterHeatmapView } from "./cluster-views/ClusterHeatmapView";
import { ClusterTableView } from "./cluster-views/ClusterTableView";
import type { ClusterView, ClusterViewProps } from "./cluster-views/types";
import { useClusterView } from "./cluster-views/use-cluster-view";

const ClusterRadarView = lazy(() =>
  import("./cluster-views/ClusterRadarView").then((m) => ({ default: m.ClusterRadarView })),
);

const views = [
  { value: "card", label: "Card", Component: ClusterCardView },
  { value: "table", label: "Table", Component: ClusterTableView },
  { value: "heatmap", label: "Heatmap", Component: ClusterHeatmapView },
  { value: "radar", label: "Radar", Component: ClusterRadarView },
] satisfies { value: ClusterView; label: string; Component: ComponentType<ClusterViewProps> }[];

export function ClusterViewsSection({ facets, status, service, onStatusChange, onServiceChange, since, isLoading }: {
  facets?: CrossFiltered;
  status: ClusterStatus | "all";
  service: string;
  onStatusChange: (status: ClusterStatus | "all") => void;
  onServiceChange: (service: string) => void;
  since: string;
  isLoading: boolean;
}) {
  const { view, selectView } = useClusterView();
  const [selectedId, setSelectedId] = useState<string>();
  const section = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLElement | SVGElement | null>(null);
  const filtered = facets?.grid;
  const sorted = useMemo(() => [...(filtered ?? [])].sort((a, b) =>
    b.score - a.score || Date.parse(b.last_seen) - Date.parse(a.last_seen) || a.cluster_id.localeCompare(b.cluster_id),
  ), [filtered]);

  // Giữ truy vấn lịch sử ở ngoài các tab để đổi cách hiển thị không gọi lại API.
  const histories = useQueries({
    queries: sorted.map((cluster) => clusterHistoryOptions(cluster.cluster_id)),
    combine: (results) => results.map((result) => result.data?.points),
  });
  const clusters = useMemo(() => {
    const windowStart = Date.parse(since);
    return sorted.map((cluster, index) => ({
      ...cluster,
      history: histories[index]?.filter((point) => Date.parse(point.recorded_at) >= windowStart),
    }));
  }, [sorted, histories, since]);
  const selected = clusters.find((cluster) => cluster.cluster_id === selectedId);

  function openCluster(id: string) {
    const active = document.activeElement;
    trigger.current = (active instanceof HTMLElement || active instanceof SVGElement)
      && active.closest('[role="tabpanel"]') ? active : null;
    setSelectedId(id);
  }

  function restoreFocus() {
    const activeTab = section.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    (trigger.current?.isConnected ? trigger.current : activeTab)?.focus();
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
      <ClusterDetailSheet cluster={selected} onClose={() => setSelectedId(undefined)} onRestoreFocus={restoreFocus} />
    </section>
  );
}
