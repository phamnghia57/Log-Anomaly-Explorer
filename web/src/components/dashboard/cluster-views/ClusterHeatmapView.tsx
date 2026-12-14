import { useMemo, useRef, useState } from "react";
import { HandlingIcon, HandlingLegend } from "@/components/incident/HandlingBadge";
import { ownership } from "@/lib/incident-ownership";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ClusterStatusBadge } from "@/components/StatusBadge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CLUSTER_STATUS_LABELS, CLUSTER_STATUS_STYLES } from "@/lib/cluster-status-style";
import { formatDateTime } from "@/lib/format";
import { ClusterViewPagination } from "./ClusterViewPagination";
import { buildHeatmap } from "./chart-data";
import type { ClusterViewProps } from "./types";

const PAGE_SIZE = 12;
const EMPTY_CELL = "bg-muted/40 text-muted-foreground";

export function ClusterHeatmapView({ clusters, onSelect }: ClusterViewProps) {
  const [requestedPage, setPage] = useState(0);
  const { patterns, rows, others, omitted } = useMemo(() => buildHeatmap(clusters), [clusters]);
  const pageCount = Math.ceil(rows.length / PAGE_SIZE);
  const page = Math.min(requestedPage, Math.max(0, pageCount - 1));

  if (!rows.length) {
    return (
      <p role="status" className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
        Không đủ dữ liệu để dựng Heatmap. Cần cụm có Service, Pattern, score và trạng thái hợp lệ.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">Mỗi ô hiển thị số log của cụm có score cao nhất tại giao điểm Service và Pattern.</p>
      <ul aria-label="Chú giải màu Heatmap" className="flex flex-wrap items-center gap-2 text-xs">
        <li><ClusterStatusBadge status="normal" /></li>
        <li><ClusterStatusBadge status="anomalous" /></li>
        <li><ClusterStatusBadge status="alerted" /></li>
        <li className={`rounded px-2 py-0.5 ${EMPTY_CELL}`}>Không có cụm</li>
      </ul>
      {clusters.some((c) => c.handling) && <HandlingLegend />}
      {omitted > 0 && (
        <p role="status" className="text-xs text-muted-foreground">
          {omitted} cụm thiếu Service, Pattern, score hoặc trạng thái hợp lệ.
        </p>
      )}
      <div className="grafana-panel overflow-hidden rounded-xl border bg-card">
        <Table aria-label="Heatmap Service × Pattern" className="w-max min-w-0">
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className="sticky left-0 z-10 min-w-32 bg-card">Service / Pattern</TableHead>
              {patterns.map((pattern) => (
                <TableHead key={pattern} scope="col" title={pattern} className="w-16 p-1 text-center">
                  <span className="line-clamp-3 w-16 whitespace-normal break-words font-mono text-[10px]">{pattern}</span>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(({ service, cells }) => (
              <TableRow key={service}>
                <th scope="row" title={service} className="sticky left-0 z-10 max-w-40 bg-card px-2 text-left font-normal">
                  <span className="block truncate font-mono text-xs">{service}</span>
                </th>
                {patterns.map((pattern) => {
                  const cluster = cells.get(pattern);
                  const more = cluster && others.get(cluster.cluster_id);
                  const handling = cluster?.handling && ownership(cluster.handling);
                  const logs = cluster?.logs_total ?? cluster?.log_ids?.length;
                  const logLabel = logs?.toLocaleString("vi-VN");
                  const statusLabel = cluster && CLUSTER_STATUS_LABELS[cluster.status];
                  return (
                    <TableCell key={pattern} className="p-1 text-center font-mono text-xs">
                      {cluster ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              aria-haspopup="dialog"
                              aria-description={handling?.summary}
                              aria-label={`Mở cụm ${pattern} · ${service} · ${statusLabel} · ${logLabel === undefined ? "Chưa có số log" : `Số log ${logLabel}`}`}
                              className={`inline-flex size-16 cursor-pointer flex-col items-center justify-center gap-0.5 rounded font-medium hover:ring-1 hover:ring-ring focus-visible:ring-2 focus-visible:ring-ring ${CLUSTER_STATUS_STYLES[cluster.status]}`}
                              onClick={(event) => onSelect(cluster.cluster_id, event.currentTarget)}
                            >
                              <span className="inline-flex items-center gap-1">
                                {cluster.handling && <HandlingIcon incident={cluster.handling} />}{logLabel ?? "—"}
                              </span>
                              <span className="font-sans text-[10px] leading-tight">{statusLabel}</span>
                            </button>
                          </TooltipTrigger>
                          <TooltipContent sideOffset={4}>
                            <div className="min-w-0 space-y-1">
                              <p className="break-words font-mono">{pattern}</p>
                              <p>Phát hiện {statusLabel}</p>
                              {handling && <p>{handling.summary}</p>}
                              {more && <p>Còn {more.length} cụm cùng mẫu</p>}
                              <p>Score {cluster.score.toFixed(2)}</p>
                              <p>Số log {logLabel ?? "chưa có dữ liệu"}</p>
                              <p>Gần nhất {Number.isFinite(Date.parse(cluster.last_seen)) ? formatDateTime(cluster.last_seen) : "chưa có dữ liệu"}</p>
                            </div>
                          </TooltipContent>
                        </Tooltip>
                      ) : (
                        <span aria-label="Không có cụm" className={`inline-flex size-16 items-center justify-center rounded ${EMPTY_CELL}`}>—</span>
                      )}
                      {more && <OtherClusters clusters={more} onSelect={onSelect} />}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ClusterViewPagination page={page} pageCount={pageCount} onPageChange={setPage} />
    </div>
  );
}

function OtherClusters({ clusters, onSelect }: ClusterViewProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const opening = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger ref={trigger} className="mx-auto mt-1 block cursor-pointer rounded border px-1 text-xs">
        +{clusters.length} cụm
      </DropdownMenuTrigger>
      <DropdownMenuContent aria-label="Các cụm cùng mẫu" className="w-72 max-w-[90vw]"
        onCloseAutoFocus={(event) => {
          if (opening.current) event.preventDefault();
          opening.current = false;
        }}>
        {clusters.map((item) => (
          <DropdownMenuItem key={item.cluster_id} className="whitespace-normal wrap-anywhere"
            onSelect={() => {
              if (!trigger.current) return;
              opening.current = true;
              onSelect(item.cluster_id, trigger.current);
            }}>
            {item.cluster_id} · {item.score.toFixed(2)} · {item.handling ? ownership(item.handling).summary : "—"}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
