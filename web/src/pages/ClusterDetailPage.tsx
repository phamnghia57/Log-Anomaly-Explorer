import { Suspense, lazy, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useCluster, useClusterHistory } from "@/lib/queries";
import { ownership } from "@/lib/incident-ownership";
import { formatDateTime } from "@/lib/format";
import { getJaegerTraceUrl, type IncidentEpisode } from "@/lib/api";
import { AppShell } from "@/components/layout/AppShell";
import { readAutoRefresh } from "@/components/dashboard/auto-refresh";
import { clusterLogCount } from "@/components/dashboard/cluster-views/types";
import { ClusterStatusBadge } from "@/components/StatusBadge";
import { CopyValue } from "@/components/CopyValue";
import { LogTable } from "@/components/LogTable";
import { IncidentActions } from "@/components/incident/IncidentActions";
import { IncidentEpisodes } from "@/components/incident/IncidentEpisodes";
import { IncidentEvidence } from "@/components/incident/IncidentEvidence";
import { IncidentTimeline } from "@/components/incident/IncidentTimeline";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowLeft, ExternalLink, GitBranch } from "lucide-react";

const TRACE_PREVIEW_COUNT = 40;
// Khop mac dinh `logs_limit` cua GET /clusters/{id} (api-contract.md).
const LOGS_PAGE_SIZE = 100;
// Tran `logs_limit` cua API - xin qua muc nay API tra 422, nen phai chan o day.
const LOGS_MAX = 1000;

// Tach rieng chunk ECharts, cung ly do voi AnomalyScoreChart o DashboardPage.
const ClusterScoreHistoryChart = lazy(() =>
  import("@/components/incident/ClusterScoreHistoryChart").then((m) => ({
    default: m.ClusterScoreHistoryChart,
  })),
);

// Panel AI Assistant - tach rieng chunk vi khong phai ai cung mo, khong can
// tai cung luc voi phan con lai cua Incident View.
const AssistantPanel = lazy(() =>
  import("@/components/incident/AssistantPanel").then((m) => ({ default: m.AssistantPanel })),
);

export function ClusterDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { state, key: locationKey } = useLocation();
  const dashboardSearch = typeof state?.dashboardSearch === "string" ? state.dashboardSearch : "";
  const [showAllTraces, setShowAllTraces] = useState(false);
  const [selection, setSelection] = useState<{ locationKey: string; episode: IncidentEpisode }>();
  const archived = selection?.locationKey === locationKey ? selection.episode : undefined;
  // A bell link can target this same cluster while an older episode is selected.
  useEffect(() => {
    if (state?.assignmentEpisodeId) window.scrollTo(0, 0);
  }, [locationKey, state]);

  // Dung chung lua chon tu lam moi voi Dashboard (ke ca "Tat").
  const [autoRefreshMs] = useState(readAutoRefresh);

  const { data, isLoading, isError, error, fetchNextPage, refetch, hasNextPage, isFetchingNextPage, isFetchNextPageError } =
    useCluster(id, LOGS_PAGE_SIZE, LOGS_MAX, autoRefreshMs);
  const cluster = data?.pages[0];
  const logs = data?.pages.flatMap((page) => page.logs ?? []) ?? [];
  const logsLoaded = (data?.pages.length ?? 0) * LOGS_PAGE_SIZE;
  const { data: history } = useClusterHistory(id, autoRefreshMs);

  return (
    <AppShell title="Incident View" pageScroll>
      <div className="space-y-6">
        <Button variant="ghost" size="sm" asChild className="-ml-2 gap-1.5">
          <Link to={{ pathname: "/", search: dashboardSearch }}>
            <ArrowLeft className="h-4 w-4" />
            Về danh sách cụm
          </Link>
        </Button>

        {isLoading && (
          <div className="space-y-3">
            <Skeleton className="h-40" />
            <Skeleton className="h-64" />
          </div>
        )}

        {isError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error instanceof Error ? error.message : `Không tìm thấy cụm "${id}".`}
          </div>
        )}

        {!archived && cluster?.incident && state?.assignmentEpisodeId && state.assignmentEpisodeId !== cluster.incident.episode_id && (
          <p role="status" className="text-sm text-muted-foreground">
            Đợt được thông báo đã kết thúc. Bạn đang xem đợt hiện tại của cụm.
          </p>
        )}
        {cluster && <IncidentEpisodes key={cluster.cluster_id} clusterId={cluster.cluster_id}
          current={cluster.incident ?? null} selected={archived} refreshMs={autoRefreshMs}
          onSelect={(episode) => setSelection(episode ? { locationKey, episode } : undefined)} />}

        {cluster && archived && (
          <>
            <Card className="py-5">
              <CardContent className="space-y-3 px-5">
                <h2 className="font-semibold">Đợt #{archived.episode} · Đã đóng</h2>
                <p className="text-xs text-muted-foreground">Đợt trước · Chỉ đọc</p>
                <IncidentTimeline episode={archived} />
              </CardContent>
            </Card>
            <IncidentEvidence key={archived.episode_id} clusterId={cluster.cluster_id}
              episode={archived} service={cluster.service} />
          </>
        )}

        {cluster && !archived && (
          <>
            <Card className="py-5">
              <CardContent className="px-5">
                <dl className="mb-3 flex flex-wrap gap-x-5 gap-y-2 text-xs">
                  <div className="flex items-center gap-2">
                    <dt className="text-muted-foreground">Phát hiện</dt>
                    <dd><ClusterStatusBadge status={cluster.status} /></dd>
                  </div>
                  <div className="flex items-center gap-2">
                    <dt className="text-muted-foreground">Xử lý</dt>
                    <dd>
                      <Badge variant="secondary" role="status" aria-label="Trạng thái xử lý"
                        className={cluster.incident ? ownership(cluster.incident).badge : undefined}>
                        {cluster.incident ? ownership(cluster.incident).label : "Chưa khả dụng"}
                      </Badge>
                    </dd>
                  </div>
                </dl>
                <div className="mb-3 flex flex-wrap items-center gap-3">
                  <span className="min-w-0 [overflow-wrap:anywhere] font-mono text-xs text-muted-foreground">{cluster.cluster_id}</span>
                  <CopyValue value={cluster.cluster_id} label="cluster ID" />
                  <CopyValue value={window.location.href} label="liên kết" />
                </div>
                <h2 className="mb-4 [overflow-wrap:anywhere] font-mono text-lg font-semibold">
                  {cluster.signature || "(không có signature)"}
                </h2>

                <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-muted-foreground">Anomaly score</dt>
                    <dd className="mt-1 font-mono text-xl font-semibold">{cluster.score.toFixed(2)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-muted-foreground">Logs liên quan</dt>
                    <dd className="mt-1 text-xl font-semibold">
                      {clusterLogCount(cluster)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-muted-foreground">First seen</dt>
                    <dd className="mt-1">{formatDateTime(cluster.first_seen)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-muted-foreground">Last seen</dt>
                    <dd className="mt-1">{formatDateTime(cluster.last_seen)}</dd>
                  </div>
                </dl>

                <IncidentActions key={cluster.cluster_id} clusterId={cluster.cluster_id} incident={cluster.incident ?? null} />

                {cluster.trace_ids?.length > 0 && (
                  <div className="mt-5 border-t pt-4">
                    <p className="mb-2 flex items-center gap-1.5 text-xs uppercase tracking-wide text-muted-foreground">
                      <GitBranch className="h-3.5 w-3.5" />
                      Trace / request liên quan ({cluster.trace_ids.length})
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {(showAllTraces ? cluster.trace_ids : cluster.trace_ids.slice(0, TRACE_PREVIEW_COUNT)).map(
                        (tid) => {
                          const jaegerUrl = getJaegerTraceUrl(tid);
                          return (
                            <div key={tid} className="flex items-stretch overflow-hidden rounded-md bg-secondary">
                              <Button
                                variant="secondary"
                                size="sm"
                                className="h-auto rounded-none px-2 py-1 font-mono text-xs"
                                onClick={() => navigate(`/search?trace_id=${encodeURIComponent(tid)}`)}
                                title="Lọc log theo trace này"
                              >
                                {tid.slice(0, 16)}
                              </Button>
                              {jaegerUrl && (
                                <a
                                  href={jaegerUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  title="Xem trace trên Jaeger"
                                  aria-label={`Xem trace trên Jaeger: ${tid}`}
                                  className="flex items-center gap-1.5 border-l border-background/50 px-2 py-1 text-xs font-medium text-primary hover:bg-accent hover:underline"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                            </div>
                          );
                        },
                      )}
                      {!showAllTraces && cluster.trace_ids.length > TRACE_PREVIEW_COUNT && (
                        <Button variant="link" size="sm" onClick={() => setShowAllTraces(true)}>
                          +{cluster.trace_ids.length - TRACE_PREVIEW_COUNT} trace khác
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {cluster.incident && <IncidentEvidence key={cluster.incident.episode_id}
              clusterId={cluster.cluster_id} episode={cluster.incident} service={cluster.service} />}

            {history && history.points.length > 0 && (
              <div className="grafana-panel min-w-0 rounded-xl border bg-card p-4 sm:p-6">
                <h2 className="mb-3 text-sm font-semibold text-muted-foreground">
                  Xu hướng anomaly score
                </h2>
                <Suspense fallback={<Skeleton className="h-40" />}>
                  <ClusterScoreHistoryChart points={history.points} />
                </Suspense>
              </div>
            )}

            <section>
              <h2 className="mb-3 text-sm font-semibold text-muted-foreground">
                Log trong cụm
                {cluster.logs_total !== undefined && (
                  <span className="ml-1 font-normal">
                    ({logs.length}/{cluster.logs_total})
                  </span>
                )}
              </h2>
              <LogTable
                logs={logs}
                pageScroll
                onTraceClick={(traceId) => navigate(`/search?trace_id=${encodeURIComponent(traceId)}`)}
              />

              {cluster.logs_total !== undefined && cluster.logs_total > logsLoaded && (
                <div className="mt-3 flex justify-center">
                  {hasNextPage ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isFetchingNextPage}
                      onClick={() => void (isFetchNextPageError ? refetch() : fetchNextPage())}
                    >
                      {isFetchingNextPage ? "Đang tải…" : isFetchNextPageError ? "Thử tải lại" : `Tải thêm ${Math.min(LOGS_PAGE_SIZE, cluster.logs_total - logsLoaded)} log`}
                    </Button>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Đã tải tối đa {LOGS_MAX} log — lọc tiếp bằng trang Search nếu cần xem phần
                      còn lại.
                    </p>
                  )}
                </div>
              )}
            </section>

          </>
        )}
        {cluster && <Suspense fallback={<Skeleton className="h-[28rem]" />}>
          <AssistantPanel key={cluster.cluster_id} clusterId={cluster.cluster_id}
            episode={archived ?? cluster.incident ?? undefined} archived={Boolean(archived)} />
        </Suspense>}
      </div>
    </AppShell>
  );
}
