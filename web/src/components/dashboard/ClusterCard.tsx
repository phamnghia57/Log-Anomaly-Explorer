import { lazy, Suspense } from "react";
import { formatRelative } from "@/lib/format";
import { HandlingBadge } from "@/components/incident/HandlingBadge";
import { ClusterStatusBadge } from "@/components/StatusBadge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { GitBranch } from "lucide-react";
import { CLUSTER_STATUS_ACCENT, clusterLogCount, type ClusterViewProps, type DashboardCluster } from "./cluster-views/types";
import { ClusterScoreBar } from "./ClusterScoreBar";

const ClusterCardSparkline = lazy(() =>
  import("./ClusterCardSparkline").then((m) => ({ default: m.ClusterCardSparkline })),
);

export function ClusterCard({ cluster: c, onSelect }: { cluster: DashboardCluster; onSelect: ClusterViewProps["onSelect"] }) {
  return (
    <div className="group relative min-w-0" data-cluster-history-id={c.cluster_id}>
      <button
        type="button"
        onClick={(event) => onSelect(c.cluster_id, event.currentTarget)}
        className="absolute inset-0 cursor-pointer rounded-xl focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Mở cụm ${c.signature || c.cluster_id}`}
        aria-haspopup="dialog"
      />
      <Card className="grafana-panel pointer-events-none h-full gap-4 py-5 transition group-hover:border-primary/40">
        <CardHeader className="flex-row items-start justify-between gap-2 px-4">
          <div className="flex items-center gap-2">
            <ClusterStatusBadge status={c.status} />
            {c.service && (
              <span className="truncate font-mono text-[10px] text-muted-foreground">{c.service}</span>
            )}
          </div>
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <GitBranch className="h-3 w-3" />
            {(c.trace_ids ?? []).length}
          </span>
        </CardHeader>
        <CardContent className="space-y-3 px-4">
          <HandlingBadge incident={c.handling} available={c.incidentAvailable} showTime />
          {/* Khoi "pattern": signature da chuan hoa (normalize_message trong
              clustering/src/clustering.py) trong boi canh ro rang hon, kem
              so log cua chinh pattern nay - giong cach cac tool log/APM
              hien thi "top pattern" cua 1 cum loi. */}
          <div className={`border-l-2 pl-2 ${CLUSTER_STATUS_ACCENT[c.status]}`}>
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                Pattern
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">
                {clusterLogCount(c).toLocaleString("vi-VN")} log
              </span>
            </div>
            <p className="line-clamp-2 font-mono text-xs">{c.signature || c.cluster_id}</p>
          </div>

          <ClusterScoreBar score={c.score} />

          <div className="h-[45px]">
            {c.history && c.history.length > 0 && (
              <Suspense fallback={null}>
                <div className="flex min-w-0 items-center justify-between gap-3 border-t border-border/50 pt-1">
                  <p className="text-[10px] font-medium text-muted-foreground">Xu hướng score</p>
                  <div className="w-[45%] min-w-20 max-w-40">
                    <ClusterCardSparkline points={c.history} />
                  </div>
                </div>
              </Suspense>
            )}
          </div>

          <p className="text-xs text-muted-foreground">Gần nhất: {formatRelative(c.last_seen)}</p>
        </CardContent>
      </Card>
    </div>
  );
}
