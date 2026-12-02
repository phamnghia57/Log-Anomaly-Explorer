import { lazy, Suspense } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import { ClusterStatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime } from "@/lib/format";
import { serviceOf } from "../facet-filters";
import { clusterLogCount, type DashboardCluster } from "./types";

const HistoryChart = lazy(() => import("@/components/ClusterHistoryChart").then((m) => ({ default: m.ClusterHistoryChart })));

export function ClusterDetailSheet({ cluster, onClose, onRestoreFocus }: {
  cluster: DashboardCluster | undefined;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  return (
    <Sheet open={Boolean(cluster)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent
        showCloseButton={false}
        className="overflow-y-auto p-5 data-[side=right]:w-full sm:data-[side=right]:max-w-xl"
        onCloseAutoFocus={(event) => { event.preventDefault(); onRestoreFocus(); }}
      >
        {cluster && (
          <>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <SheetTitle>Chi tiết cụm</SheetTitle>
                <SheetDescription className="mt-1 break-all font-mono">{cluster.cluster_id}</SheetDescription>
              </div>
              <SheetClose asChild>
                <Button type="button" variant="ghost" size="icon" aria-label="Đóng chi tiết cụm">
                  <X aria-hidden="true" />
                </Button>
              </SheetClose>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ClusterStatusBadge status={cluster.status} />
              <span className="break-all font-mono text-xs text-muted-foreground">{serviceOf(cluster)}</span>
            </div>
            <p className="break-words font-mono">{cluster.signature || cluster.cluster_id}</p>
            <dl className="grid grid-cols-2 gap-3 rounded-lg border p-3">
              <div><dt>Anomaly score</dt><dd className="font-mono">{cluster.score.toFixed(2)}</dd></div>
              <div><dt>Gần nhất</dt><dd>{formatDateTime(cluster.last_seen)}</dd></div>
              <div><dt>Số log</dt><dd>{clusterLogCount(cluster).toLocaleString("vi-VN")}</dd></div>
              <div><dt>Số trace</dt><dd>{(cluster.trace_ids?.length ?? 0).toLocaleString("vi-VN")}</dd></div>
            </dl>
            <div className="min-w-0">
              <h3 className="mb-2 font-medium">Xu hướng anomaly score</h3>
              {cluster.history?.length ? (
                <Suspense fallback={<Skeleton className="h-40" />}>
                  <HistoryChart points={cluster.history} />
                </Suspense>
              ) : <p className="text-sm text-muted-foreground">Chưa có dữ liệu xu hướng.</p>}
            </div>
            <Button asChild className="self-start">
              <Link to={`/clusters/${encodeURIComponent(cluster.cluster_id)}`}>Xem chi tiết đầy đủ</Link>
            </Button>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
