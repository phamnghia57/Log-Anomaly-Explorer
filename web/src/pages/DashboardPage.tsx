import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { CLUSTER_TRIAGE_QUERY_KEY, useClusteringHeartbeat, useClusters } from "@/lib/queries";
import { AppShell } from "@/components/layout/AppShell";
import { StatCards } from "@/components/dashboard/StatCards";
import { ClusterViewsSection } from "@/components/dashboard/ClusterViewsSection";
import { crossFilterClusters } from "@/components/dashboard/facet-filters";
import { readAutoRefresh, saveAutoRefresh } from "@/components/dashboard/auto-refresh";
import { useClusterTriage } from "@/components/dashboard/cluster-views/use-cluster-triage";
import { useClusterView } from "@/components/dashboard/cluster-views/use-cluster-view";
import {
  TIME_RANGES, TimeRangeControl, sinceFromRange, type TimeRangeKey,
} from "@/components/dashboard/TimeRangeControl";
import { Skeleton } from "@/components/ui/skeleton";

// ECharts kha nang (~400kB gzip) - tach rieng chunk, chi tai khi Dashboard
// thuc su render (khong chan FCP cua shell/skeleton).
const AnomalyScoreChart = lazy(() =>
  import("@/components/dashboard/AnomalyScoreChart").then((m) => ({ default: m.AnomalyScoreChart })),
);

export function DashboardPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("status");
  const status = requested === "normal" || requested === "anomalous" || requested === "alerted" ? requested : "all";
  const service = params.get("service") || "all";
  const requestedRange = params.get("range");
  const range = requestedRange && Object.hasOwn(TIME_RANGES, requestedRange) ? requestedRange as TimeRangeKey : "24h";

  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value === "all") next.delete(key);
    else next.set(key, value);
    setParams(next, { preventScrollReset: true });
  }

  const [autoRefreshMs, setAutoRefreshMs] = useState(readAutoRefresh);
  const { view, selectView } = useClusterView();
  const queryClient = useQueryClient();

  // QUAN TRONG: khong goi sinceFromRange(range) truc tiep trong than ham render.
  // No doc Date.now() nen moi lan render ra 1 chuoi ISO khac nhau -> queryKey
  // cua useClusters doi lien tuc -> React Query coi la query moi moi lan,
  // bao giai refetch vo han, UI ket o loading mai (da gap that, xem commit
  // nay). useMemo khoa `since` lai, chi tinh lai khi NGUOI DUNG doi `range`.
  const since = useMemo(() => sinceFromRange(range), [range]);
  const { data, isLoading, isFetching, isError, error, refetch } = useClusters(since, autoRefreshMs);
  const triage = useClusterTriage({ since, status, service, view, autoRefreshMs });
  const { data: lastProcessedAt } = useClusteringHeartbeat(autoRefreshMs === false || !data ? false : 5_000);
  const seenHeartbeat = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (lastProcessedAt === undefined) return;
    if (seenHeartbeat.current !== undefined && seenHeartbeat.current !== lastProcessedAt) {
      void refetch();
      void queryClient.invalidateQueries({ queryKey: CLUSTER_TRIAGE_QUERY_KEY });
    }
    seenHeartbeat.current = lastProcessedAt;
  }, [lastProcessedAt, refetch, queryClient]);

  // Loc hien thi theo status + service o client (data da tai day du trong
  // khoang thoi gian). Cross-filter: moi facet dem tren tap DA LOC BOI FACET
  // KIA (vd. chon status=alerted thi so dem cua tung service chi tinh trong
  // cac cum alerted), giong cach Datadog/Kibana hien facet.
  const facets = useMemo(() => {
    if (!data) return undefined;
    return crossFilterClusters(data.clusters, status, service);
  }, [data, status, service]);
  const filtered = facets?.grid;

  return (
    <AppShell title="Dashboard">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-muted-foreground">Tổng quan</h2>
          <TimeRangeControl
            range={range}
            onRangeChange={(value) => setFilter("range", value)}
            autoRefreshMs={autoRefreshMs}
            onAutoRefreshChange={(ms) => {
              setAutoRefreshMs(ms);
              saveAutoRefresh(ms);
            }}
            onRefresh={() => {
              void refetch();
              void queryClient.invalidateQueries({ queryKey: CLUSTER_TRIAGE_QUERY_KEY });
            }}
            isFetching={isFetching || triage.isFetching}
          />
        </div>

        {isLoading && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
        )}

        {isError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error instanceof Error ? error.message : "Không tải được dữ liệu."}
          </div>
        )}

        {filtered && <StatCards clusters={filtered} />}

        {filtered && filtered.length > 0 && (
          <div className="rounded-xl border bg-card p-4">
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">
              Top 10 cụm theo anomaly score
            </h2>
            <Suspense fallback={<Skeleton className="h-40" />}>
              <AnomalyScoreChart clusters={filtered} />
            </Suspense>
          </div>
        )}

        <ClusterViewsSection
          view={view} selectView={selectView} triage={triage}
          status={status} service={service}
          onStatusChange={(value) => setFilter("status", value)} onServiceChange={(value) => setFilter("service", value)}
          since={since}
        />
      </div>
    </AppShell>
  );
}
