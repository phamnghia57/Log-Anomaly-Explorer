import { lazy, Suspense } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useTheme } from "next-themes";
import { ClusterStatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime, formatRelative } from "@/lib/format";
import { getChartTheme } from "@/lib/chart-theme";
import type { IncidentHandling, TriageMode, TriageSort, TriageSortField } from "@/lib/api";
import { ClusterScoreBar } from "../ClusterScoreBar";
import { serviceOf } from "../facet-filters";
import { CLUSTER_STATUS_ACCENT, clusterLogCount, type ClusterViewProps } from "./types";

const Sparkline = lazy(() => import("../ClusterCardSparkline").then((m) => ({ default: m.ClusterCardSparkline })));

const handlingLabels: Record<IncidentHandling["status"], string> = {
  open: "Chưa tiếp nhận", acknowledged: "Đã tiếp nhận", resolved: "Đã đóng",
};

export function ClusterTableView({ clusters, onSelect, sort, onSort, mode, incidentAvailable }: ClusterViewProps & {
  sort?: TriageSort;
  onSort: (field: TriageSortField) => void;
  mode: TriageMode;
  incidentAvailable: boolean;
}) {
  const { resolvedTheme } = useTheme();
  const { colors } = getChartTheme(resolvedTheme);
  const scoreLimit = clusters.reduce((max, cluster) => Math.max(
    max, cluster.score, cluster.history?.length === 1 ? cluster.history[0].score : 0,
  ), 1);
  const activeSort = sort ?? { field: mode === "all" ? "score" : mode === "resolved" ? "handling" : "last_seen", direction: "desc" };

  function sortHeader(field: TriageSortField, label: string, alignRight = false) {
    const direction = activeSort.field === field ? activeSort.direction === "asc" ? "ascending" : "descending" : undefined;
    const Icon = direction === "ascending" ? ArrowUp : direction === "descending" ? ArrowDown : ArrowUpDown;
    return (
      <TableHead scope="col" aria-sort={direction} className={alignRight ? "text-right" : undefined}>
        <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-1" onClick={() => onSort(field)}>
          {label}
          <Icon aria-hidden="true" className={direction ? "text-foreground" : "text-muted-foreground"} />
        </Button>
      </TableHead>
    );
  }

  return (
    <div className="grafana-panel overflow-hidden rounded-xl border bg-card">
      <Table aria-label="Bảng cụm bất thường" className="min-w-[47rem] table-fixed [&_td]:px-2 [&_th]:px-2">
        {/* Pattern co theo chiều rộng còn lại. */}
        <colgroup>
          <col className="w-21" />
          <col className="w-29" />
          <col className="w-28" />
          <col />
          <col className="w-17" />
          <col className="w-25" />
          <col className="w-22" />
          <col className="w-26" />
        </colgroup>
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead scope="col" className="pl-3">Phát hiện</TableHead>
            <TableHead scope="col" aria-sort={activeSort.field === "handling" ? "descending" : undefined}>Xử lý</TableHead>
            <TableHead scope="col">Service</TableHead>
            <TableHead scope="col">Pattern</TableHead>
            {sortHeader("logs", "Số log", true)}
            {sortHeader("score", "Score", true)}
            <TableHead scope="col">Xu hướng</TableHead>
            {sortHeader("last_seen", "Gần nhất")}
          </TableRow>
        </TableHeader>
        <TableBody>
          {clusters.map((cluster) => {
            const pattern = cluster.signature || cluster.cluster_id;
            const accent = cluster.status === "normal" ? "border-l-transparent" : CLUSTER_STATUS_ACCENT[cluster.status];
            const singlePoint = cluster.history?.length === 1 ? cluster.history[0] : undefined;
            const showCurrentScore = cluster.history?.length === 0 && Number.isFinite(cluster.score);
            const displayedScore = singlePoint?.score ?? cluster.score;
            const pointColor = colors[singlePoint?.status ?? cluster.status];
            const pointLabel = singlePoint
              ? `1 lần đo: score ${singlePoint.score.toFixed(2)} lúc ${formatDateTime(singlePoint.recorded_at)}. Vạch bắt đầu ở mốc 0.`
              : `Score hiện tại ${cluster.score.toFixed(2)}. Chưa có điểm lịch sử trong khoảng đang xem.`;
            return (
              <TableRow key={cluster.cluster_id} className="cursor-pointer focus-within:bg-muted/50" onClick={(event) => {
                const opener = event.currentTarget.querySelector("button");
                if (opener) onSelect(cluster.cluster_id, opener);
              }}>
                <TableCell className={`border-l-2 pl-3 ${accent}`}><ClusterStatusBadge status={cluster.status} /></TableCell>
                <TableCell>
                  {cluster.handling ? (
                    <Badge variant="secondary" title={cluster.handling.resolved_at ? formatDateTime(cluster.handling.resolved_at) : undefined}
                      className={cluster.handling.status === "resolved" ? "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200" : undefined}>
                      {handlingLabels[cluster.handling.status]}
                    </Badge>
                  ) : <span className="text-xs text-muted-foreground">{incidentAvailable ? "—" : "Chưa khả dụng"}</span>}
                </TableCell>
                <TableCell className="font-mono text-xs whitespace-normal [overflow-wrap:anywhere]">{serviceOf(cluster)}</TableCell>
                <TableCell>
                  <button type="button" aria-haspopup="dialog" aria-label={`Mở cụm ${pattern}`}
                    className="block w-full cursor-pointer truncate rounded text-left font-mono text-xs hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                    title={pattern}>
                    {pattern}
                  </button>
                </TableCell>
                <TableCell className="text-right tabular-nums">{clusterLogCount(cluster).toLocaleString("vi-VN")}</TableCell>
                <TableCell><div className="flex justify-end"><ClusterScoreBar score={cluster.score} compact /></div></TableCell>
                <TableCell>
                  <div className="grid h-8 w-full min-w-0 content-center" data-cluster-history-id={cluster.cluster_id}>
                    {singlePoint || showCurrentScore ? (
                      <div role="img" aria-label={pointLabel} title={pointLabel}
                        className="flex h-8 items-center gap-1 whitespace-normal leading-tight text-[10px] text-muted-foreground">
                        <span aria-hidden="true" className="relative h-7 w-7 shrink-0">
                          <span className="absolute inset-x-0 bottom-1.5 border-b border-border" />
                          <span className="absolute bottom-1.5 left-1/2 w-0 -translate-x-1/2 border-l border-dashed"
                            style={{ height: `${20 * Math.max(0, displayedScore) / scoreLimit}px`, borderColor: pointColor }}>
                            <span className="absolute top-0 left-0 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
                              style={{ backgroundColor: pointColor }} />
                          </span>
                          <span className="absolute -bottom-1 left-0 font-mono">0</span>
                        </span>
                        <span>{singlePoint ? "1 lần đo" : "Score hiện tại"}</span>
                      </div>
                    ) : cluster.history?.length ? (
                      <Suspense fallback={<span className="text-muted-foreground">—</span>}>
                        <Sparkline points={cluster.history} />
                      </Suspense>
                    ) : <span className="text-muted-foreground">—</span>}
                  </div>
                </TableCell>
                <TableCell className="text-xs whitespace-normal text-muted-foreground" title={formatDateTime(cluster.last_seen)}>
                  {formatRelative(cluster.last_seen)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
