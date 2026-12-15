import { lazy, Suspense } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import { X } from "lucide-react";
import { AssignmentActions } from "@/components/incident/AssignmentActions";
import { HandlingBadge } from "@/components/incident/HandlingBadge";
import { ClusterStatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime } from "@/lib/format";
import { serviceOf } from "../facet-filters";
import { clusterLogCount, type DashboardCluster } from "./types";

const HistoryChart = lazy(() => import("@/components/ClusterHistoryChart").then((m) => ({ default: m.ClusterHistoryChart })));

export function ClusterDetailSheet({ cluster, historyQuery, onClose, onRestoreFocus }: {
  cluster: DashboardCluster | undefined;
  historyQuery?: Pick<UseQueryResult, "isPending" | "isFetching" | "isError" | "refetch">;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const location = useLocation();
  return (
    <Sheet open={Boolean(cluster)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent
        showCloseButton={false}
        className="gap-2 overflow-y-auto p-3 data-[side=right]:w-full sm:data-[side=right]:max-w-xl"
        onCloseAutoFocus={(event) => { event.preventDefault(); onRestoreFocus(); }}
      >
        {cluster && (
          <>
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
                <SheetTitle>Chi tiết cụm</SheetTitle>
                <SheetDescription className="break-all font-mono text-xs">{cluster.cluster_id}</SheetDescription>
              </div>
              <SheetClose asChild>
                <Button type="button" variant="ghost" size="icon" aria-label="Đóng chi tiết cụm">
                  <X aria-hidden="true" />
                </Button>
              </SheetClose>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ClusterStatusBadge status={cluster.status} />
              <HandlingBadge incident={cluster.incidentAvailable ? cluster.handling : null} available={cluster.incidentAvailable} />
              <span className="break-all font-mono text-xs text-muted-foreground">{serviceOf(cluster)}</span>
            </div>
            {cluster.handling?.assigned_by && cluster.handling.assigned_by !== cluster.handling.assigned_to
              && cluster.incidentAvailable && (
                <p className="text-xs text-muted-foreground wrap-anywhere">
                  Giao bởi {cluster.handling.assigned_by}
                  {cluster.handling.assigned_at && " · " + formatDateTime(cluster.handling.assigned_at)}
                </p>
              )}
            <p className="break-words font-mono">{cluster.signature || cluster.cluster_id}</p>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg border p-2 text-xs">
              <div><dt>Anomaly score</dt><dd className="font-mono">{cluster.score.toFixed(2)}</dd></div>
              <div><dt>Gần nhất</dt><dd>{formatDateTime(cluster.last_seen)}</dd></div>
              <div><dt>Số log</dt><dd>{clusterLogCount(cluster).toLocaleString("vi-VN")}</dd></div>
              <div><dt>Số trace</dt><dd>{(cluster.trace_ids?.length ?? 0).toLocaleString("vi-VN")}</dd></div>
            </dl>
            <div className="flex min-w-0 flex-1 flex-col">
              <h3 className="mb-1 font-medium">Xu hướng anomaly score</h3>
              {historyQuery?.isError && (
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <p role="alert" className="text-sm text-destructive">
                    {cluster.history?.length ? "Không cập nhật được lịch sử. Đang hiển thị dữ liệu đã tải." : "Không tải được lịch sử."}
                  </p>
                  <Button type="button" variant="outline" size="sm" disabled={historyQuery.isFetching}
                    onClick={() => void historyQuery.refetch()}>Thử lại</Button>
                </div>
              )}
              {cluster.history?.length ? (
                <Suspense fallback={<Skeleton className="h-40" />}>
                  <HistoryChart points={cluster.history} fillHeight />
                </Suspense>
              ) : !historyQuery?.isError && (!historyQuery || historyQuery.isPending || historyQuery.isFetching ? (
                <p role="status" className="text-sm text-muted-foreground">Đang tải lịch sử…</p>
              ) : <p className="text-sm text-muted-foreground">Chưa có dữ liệu xu hướng trong khoảng thời gian này.</p>)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {cluster.handling && cluster.incidentAvailable && (
                <AssignmentActions clusterId={cluster.cluster_id} incident={cluster.handling} compact />
              )}
              <Button asChild size="sm" className="ms-auto">
                <Link state={{ dashboardSearch: location.search }} to={`/clusters/${encodeURIComponent(cluster.cluster_id)}`}>Xem chi tiết đầy đủ</Link>
              </Button>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
