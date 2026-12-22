import { type ColumnDef, flexRender, getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { useVirtualizer, useWindowVirtualizer } from "@tanstack/react-virtual";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import type { StructuredLog } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { LevelTag } from "@/components/StatusBadge";
import { LogDetailDialog } from "@/components/LogDetailDialog";
import {
  LOG_ROW_HEIGHT,
  readLogTableDensity,
  saveLogTableDensity,
  type LogTableDensity,
} from "./log-table-density";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";

// Hàng ảo được đặt tuyệt đối nên cần dùng cùng lưới cột với tiêu đề.
const INCIDENT_LOG_COLUMNS = "grid grid-cols-[10rem_5rem_8rem_minmax(0,1fr)_8rem]";

function hasDetail(log: StructuredLog): boolean {
  return Boolean(log.stack_trace || (log.metadata && Object.keys(log.metadata).length > 0));
}

const columns: ColumnDef<StructuredLog>[] = [
  {
    id: "timestamp",
    header: "Time",
    accessorFn: (row) => row.timestamp,
    cell: ({ getValue }) => (
      <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">
        {formatDateTime(getValue<string>())}
      </span>
    ),
  },
  {
    id: "level",
    header: "Level",
    accessorFn: (row) => row.level,
    cell: ({ getValue }) => <LevelTag level={getValue<StructuredLog["level"]>()} />,
  },
  {
    id: "service",
    header: "Service",
    accessorFn: (row) => row.service,
  },
  {
    id: "message",
    header: "Message",
    accessorFn: (row) => row.message,
    cell: ({ row }) => (
      <span>
        {row.original.message}
        {hasDetail(row.original) && <span className="ml-2 text-xs text-muted-foreground">(xem chi tiết)</span>}
      </span>
    ),
  },
];

export function LogTable({
  logs,
  onTraceClick,
  onAskAssistant,
  pageScroll = false,
  pagination,
}: {
  logs: StructuredLog[];
  onTraceClick?: (traceId: string) => void;
  onAskAssistant?: (log: StructuredLog) => void;
  pageScroll?: boolean;
  pagination?: { offset: number; limit: number };
}) {
  const [activeLog, setActiveLog] = useState<StructuredLog | null>(null);
  const [density, setDensity] = useState<LogTableDensity>(readLogTableDensity);
  const parentRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  // Sap xep moi nhat len dau o day (khong phu thuoc thu tu API tra ve) - vi
  // Incident View dien "logs" bang cach tra log_ids (sap theo UUID, khong
  // phai thoi gian - xem clustering/src/anomaly_score.py) qua
  // LogStore.get_by_ids(), khong dam bao thu tu thoi gian. LogTable dung
  // chung cho ca Search lan Incident View nen sua 1 cho la du cho ca 2.
  const sortedLogs = useMemo(
    () => [...logs].sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
    [logs],
  );

  const { offset = 0, limit } = pagination ?? {};
  const pageLogs = useMemo(() => limit === undefined
    ? sortedLogs : sortedLogs.slice(offset, offset + limit), [sortedLogs, offset, limit]);

  const table = useReactTable({ data: pageLogs, columns, getCoreRowModel: getCoreRowModel() });
  const rows = table.getRowModel().rows;

  const panelVirtualizer = useVirtualizer({
    count: rows.length,
    enabled: !pageScroll,
    getScrollElement: () => parentRef.current,
    estimateSize: () => LOG_ROW_HEIGHT[density],
    overscan: 10,
  });

  const windowVirtualizer = useWindowVirtualizer({
    count: rows.length,
    enabled: pageScroll,
    estimateSize: () => LOG_ROW_HEIGHT[density],
    overscan: 10,
    scrollMargin,
    useAnimationFrameWithResizeObserver: true,
  });
  const virtualizer = pageScroll ? windowVirtualizer : panelVirtualizer;

  useLayoutEffect(() => {
    if (typeof virtualizer.measure === "function") virtualizer.measure();
  }, [density, virtualizer]);

  const handleDensityChange = (next: LogTableDensity) => {
    setDensity(next);
    saveLogTableDensity(next);
  };

  useLayoutEffect(() => {
    const body = bodyRef.current;
    const shell = body?.closest("main");
    if (!pageScroll || !body || !shell) return;

    // Sidebar width and the history chart can move the table without scrolling.
    let frame: number | undefined;
    const measure = () => {
      frame = undefined;
      setScrollMargin(body.getBoundingClientRect().top + window.scrollY);
    };
    const scheduleMeasurement = () => {
      frame ??= window.requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(scheduleMeasurement);
    observer.observe(shell);
    observer.observe(body);
    window.addEventListener("resize", scheduleMeasurement);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", scheduleMeasurement);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, [pageScroll, rows.length]);

  if (pageLogs.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
        Không có log nào khớp.
      </div>
    );
  }

  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex items-center justify-between gap-2 border-b bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
        <span>Mật độ hiển thị</span>
        <div role="group" aria-label="Mật độ hiển thị bảng log" className="inline-flex items-center gap-1">
          <Button
            type="button"
            variant={density === "compact" ? "secondary" : "ghost"}
            size="sm"
            className="h-6 px-2 text-xs"
            aria-label="Mật độ gọn"
            aria-pressed={density === "compact"}
            onClick={() => handleDensityChange("compact")}
          >
            Gọn
          </Button>
          <Button
            type="button"
            variant={density === "comfortable" ? "secondary" : "ghost"}
            size="sm"
            className="h-6 px-2 text-xs"
            aria-label="Mật độ thoải mái"
            aria-pressed={density === "comfortable"}
            onClick={() => handleDensityChange("comfortable")}
          >
            Thoải mái
          </Button>
        </div>
      </div>
      <div ref={parentRef} className={pageScroll ? "min-w-0" : "max-h-[560px] overflow-auto"}>
        <Table className={pageScroll ? "grid min-w-[42rem]" : undefined}>
          <TableHeader className={pageScroll ? "block bg-background" : "sticky top-0 z-10 bg-background"}>
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id} className={pageScroll ? INCIDENT_LOG_COLUMNS : undefined}>
                {hg.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    className={cn(
                      pageScroll && "flex items-center",
                      density === "compact" && "h-8 py-1 text-xs",
                    )}
                  >
                    {flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
                <TableHead
                  className={cn(
                    pageScroll ? "flex items-center" : "w-32",
                    density === "compact" && "h-8 py-1 text-xs",
                  )}
                >
                  Trace
                </TableHead>
              </TableRow>
            ))}
          </TableHeader>
          <TableBody ref={bodyRef} style={{ height: virtualizer.getTotalSize(), position: "relative", display: "block" }}>
            {virtualItems.map((vRow) => {
              const row = rows[vRow.index];
              return (
                <TableRow
                  key={row.id}
                  data-index={vRow.index}
                  ref={virtualizer.measureElement}
                  style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${vRow.start - (pageScroll ? scrollMargin : 0)}px)` }}
                  className={cn(pageScroll && INCIDENT_LOG_COLUMNS, hasDetail(row.original) && "cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring")}
                  tabIndex={hasDetail(row.original) ? 0 : undefined}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget || !hasDetail(row.original)) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setActiveLog(row.original);
                    }
                  }}
                  onClick={() => hasDetail(row.original) && setActiveLog(row.original)}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell
                      key={cell.id}
                      className={cn(
                        pageScroll && (cell.column.id === "message" || cell.column.id === "service") && "whitespace-normal [overflow-wrap:anywhere]",
                        density === "compact" && "py-1 text-xs",
                      )}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                  <TableCell className={cn(density === "compact" && "py-1 text-xs")}>
                    <Button
                      variant="link"
                      size="sm"
                      className="h-auto p-0 font-mono text-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTraceClick?.(row.original.trace_id);
                      }}
                    >
                      {row.original.trace_id.slice(0, 12)}
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {!pagination && <div className="border-t bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">{logs.length} log</div>}
      <LogDetailDialog
        log={activeLog}
        open={activeLog !== null}
        onOpenChange={(o) => !o && setActiveLog(null)}
        onAskAssistant={onAskAssistant}
      />
    </div>
  );
}
