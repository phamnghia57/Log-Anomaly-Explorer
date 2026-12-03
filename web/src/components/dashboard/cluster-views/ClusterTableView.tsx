import { lazy, Suspense, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { ClusterStatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime, formatRelative } from "@/lib/format";
import { ClusterScoreBar } from "../ClusterScoreBar";
import { serviceOf } from "../facet-filters";
import { CLUSTER_STATUS_ACCENT, clusterLogCount, type ClusterViewProps, type DashboardCluster } from "./types";

const Sparkline = lazy(() => import("../ClusterCardSparkline").then((m) => ({ default: m.ClusterCardSparkline })));

const sortValues = {
  score: (cluster: DashboardCluster) => cluster.score,
  logs: clusterLogCount,
  lastSeen: (cluster: DashboardCluster) => Date.parse(cluster.last_seen),
};
type SortField = keyof typeof sortValues;
type SortDirection = "ascending" | "descending";

export function ClusterTableView({ clusters, onSelect }: ClusterViewProps) {
  const [sort, setSort] = useState<{ field: SortField; direction: SortDirection }>({
    field: "score", direction: "descending",
  });
  const sorted = useMemo(() => {
    const valueOf = sortValues[sort.field];
    return [...clusters].sort((a, b) => {
      const aValue = valueOf(a);
      const bValue = valueOf(b);
      // Giá trị thiếu hoặc không hợp lệ luôn nằm cuối bảng ở cả hai chiều sắp xếp.
      if (!Number.isFinite(aValue) || !Number.isFinite(bValue)) {
        return Number(Number.isFinite(bValue)) - Number(Number.isFinite(aValue));
      }
      return sort.direction === "descending" ? bValue - aValue : aValue - bValue;
    });
  }, [clusters, sort]);

  function sortHeader(field: SortField, label: string, alignRight = false) {
    const direction = sort.field === field ? sort.direction : undefined;
    const Icon = direction === "ascending" ? ArrowUp : direction === "descending" ? ArrowDown : ArrowUpDown;
    return (
      <TableHead scope="col" aria-sort={direction} className={alignRight ? "text-right" : undefined}>
        <Button type="button" variant="ghost" size="sm" onClick={() => {
          setSort((current) => ({
            field,
            direction: current.field === field && current.direction === "descending" ? "ascending" : "descending",
          }));
        }}>
          {label}
          <Icon aria-hidden="true" className={direction ? "text-foreground" : "text-muted-foreground"} />
        </Button>
      </TableHead>
    );
  }

  return (
    <div className="grafana-panel overflow-hidden rounded-xl border bg-card">
      <Table aria-label="Bảng cụm bất thường">
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead scope="col" className="pl-3">Trạng thái</TableHead>
            <TableHead scope="col">Service</TableHead>
            <TableHead scope="col">Pattern</TableHead>
            {sortHeader("logs", "Số log", true)}
            {sortHeader("score", "Score", true)}
            <TableHead scope="col">Xu hướng</TableHead>
            {sortHeader("lastSeen", "Gần nhất")}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((cluster) => {
            const pattern = cluster.signature || cluster.cluster_id;
            const accent = cluster.status === "normal" ? "border-l-transparent" : CLUSTER_STATUS_ACCENT[cluster.status];
            return (
              <TableRow key={cluster.cluster_id} data-cluster-history-id={cluster.cluster_id}
                className="cursor-pointer focus-within:bg-muted/50" onClick={(event) => {
                event.currentTarget.querySelector("button")?.focus({ preventScroll: true });
                onSelect(cluster.cluster_id);
              }}>
                <TableCell className={`border-l-2 pl-3 ${accent}`}><ClusterStatusBadge status={cluster.status} /></TableCell>
                <TableCell className="font-mono text-xs">{serviceOf(cluster)}</TableCell>
                <TableCell>
                  <button type="button" aria-haspopup="dialog" aria-label={`Mở cụm ${pattern}`}
                    className="block min-w-32 max-w-56 cursor-pointer truncate rounded text-left font-mono text-xs hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                    title={pattern}>
                    {pattern}
                  </button>
                </TableCell>
                <TableCell className="text-right tabular-nums">{clusterLogCount(cluster).toLocaleString("vi-VN")}</TableCell>
                <TableCell><div className="flex justify-end"><ClusterScoreBar score={cluster.score} /></div></TableCell>
                <TableCell>
                  <div className="grid h-10 w-24 content-center">
                    {cluster.history?.length ? (
                      <Suspense fallback={<span className="text-muted-foreground">—</span>}>
                        <Sparkline points={cluster.history} />
                      </Suspense>
                    ) : <span className="text-muted-foreground">—</span>}
                  </div>
                </TableCell>
                <TableCell className="text-xs text-muted-foreground" title={formatDateTime(cluster.last_seen)}>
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
