import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import type { ClusterStatus } from "@/lib/api";
import { useClusteringHeartbeat, useClusters } from "@/lib/queries";
import { AppShell } from "@/components/layout/AppShell";
import { StatCards } from "@/components/dashboard/StatCards";
import { ClusterViewsSection } from "@/components/dashboard/ClusterViewsSection";
import { crossFilterClusters } from "@/components/dashboard/facet-filters";
import { readAutoRefresh, saveAutoRefresh } from "@/components/dashboard/auto-refresh";
import {
  TimeRangeControl, sinceFromRange, type TimeRangeKey,
} from "@/components/dashboard/TimeRangeControl";
import { Skeleton } from "@/components/ui/skeleton";

// ECharts kha nang (~400kB gzip) - tach rieng chunk, chi tai khi Dashboard
// thuc su render (khong chan FCP cua shell/skeleton).
const AnomalyScoreChart = lazy(() =>
  import("@/components/dashboard/AnomalyScoreChart").then((m) => ({ default: m.AnomalyScoreChart })),
);

export function DashboardPage() {
  const [status, setStatus] = useState<ClusterStatus | "all">("all");
  const [service, setService] = useState<string | "all">("all");
  const [range, setRange] = useState<TimeRangeKey>("24h");
  const [autoRefreshMs, setAutoRefreshMs] = useState(readAutoRefresh);

  // QUAN TRONG: khong goi sinceFromRange(range) truc tiep trong than ham render.
  // No doc Date.now() nen moi lan render ra 1 chuoi ISO khac nhau -> queryKey
  // cua useClusters doi lien tuc -> React Query coi la query moi moi lan,
  // bao giai refetch vo han, UI ket o loading mai (da gap that, xem commit
  // nay). useMemo khoa `since` lai, chi tinh lai khi NGUOI DUNG doi `range`.
  const since = useMemo(() => sinceFromRange(range), [range]);
  const { data, dataUpdatedAt, isLoading, isFetching, isError, error, refetch } = useClusters(since, autoRefreshMs);
  const { data: lastProcessedAt } = useClusteringHeartbeat(autoRefreshMs === false || !data ? false : 5_000);
  const seenHeartbeat = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (lastProcessedAt === undefined) return;
    if (seenHeartbeat.current !== undefined && seenHeartbeat.current !== lastProcessedAt) void refetch();
    seenHeartbeat.current = lastProcessedAt;
  }, [lastProcessedAt, refetch]);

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
            onRangeChange={setRange}
            autoRefreshMs={autoRefreshMs}
            onAutoRefreshChange={(ms) => {
              setAutoRefreshMs(ms);
              saveAutoRefresh(ms);
            }}
            onRefresh={() => refetch()}
            isFetching={isFetching}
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
          facets={facets} status={status} service={service}
          onStatusChange={setStatus} onServiceChange={setService}
          since={since} listUpdatedAt={dataUpdatedAt} isLoading={isLoading}
        />
      </div>
    </AppShell>
  );
}
