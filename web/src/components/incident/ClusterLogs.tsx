import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { LogTable } from "@/components/LogTable";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ClusterRecord, StructuredLog } from "@/lib/api";
import { CLUSTER_LOG_BATCH_SIZE, useCluster } from "@/lib/queries";

const PAGE_SIZE = 10;

// Check cached batches too. A background refresh can replace the first batch
// while the user is still looking at a later page.
function sameLogList(first: ClusterRecord, batch: ClusterRecord) {
  const ids = first.log_ids ?? [];
  const other = batch.log_ids ?? [];
  return first.logs_total === batch.logs_total && ids.length === other.length
    && ids.every((id, index) => id === other[index]);
}

export function ClusterLogs({ cluster, refreshMs, onAskAssistant }: {
  cluster: ClusterRecord;
  refreshMs: number | false;
  onAskAssistant?: (log: StructuredLog) => void;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [selected, setSelected] = useState(0);
  const total = cluster.logs_total ?? cluster.logs?.length ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(selected, pages - 1);
  const start = page * PAGE_SIZE;
  const batchOffset = Math.floor(start / CLUSTER_LOG_BATCH_SIZE) * CLUSTER_LOG_BATCH_SIZE;
  // The initial cluster response already contains the first batch.
  const batch = useCluster(batchOffset ? cluster.cluster_id : undefined, {
    logsOffset: batchOffset, refetchIntervalMs: refreshMs,
  });
  const data = batchOffset ? batch.data : cluster;
  const firstButton = Math.max(0, Math.min(page - 2, pages - 5));

  return (
    <section aria-label="Log trong cụm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-muted-foreground">
          Log trong cụm{" "}
          <span className="font-normal" aria-live="polite">
            ({total ? start + 1 : 0}–{Math.min(start + PAGE_SIZE, total)}/{total})
          </span>
        </h2>
        {pages > 1 && (
          <nav aria-label="Phân trang log trong cụm" className="flex items-center gap-1">
            <Button size="icon-sm" variant="outline" aria-label="Trang trước" disabled={page === 0}
              onClick={() => setSelected(page - 1)}>
              <ChevronLeft aria-hidden="true" />
            </Button>
            {Array.from({ length: Math.min(pages, 5) }, (_, i) => firstButton + i).map(index => (
              <Button key={index} size="sm" className="min-w-7 px-1.5 tabular-nums"
                variant={page === index ? "default" : "ghost"} aria-label={`Trang ${index + 1}`}
                aria-current={page === index ? "page" : undefined} onClick={() => setSelected(index)}>
                {index + 1}
              </Button>
            ))}
            <Button size="icon-sm" variant="outline" aria-label="Trang sau" disabled={page + 1 === pages}
              onClick={() => setSelected(page + 1)}>
              <ChevronRight aria-hidden="true" />
            </Button>
          </nav>
        )}
      </div>
      {batchOffset > 0 && data && !sameLogList(cluster, data) ? (
        <div role="alert" className="flex items-center gap-2 text-sm">
          Danh sách log đã thay đổi.
          <Button variant="outline" size="sm" disabled={batch.isFetching}
            onClick={() => void client.invalidateQueries({ queryKey: ["cluster", cluster.cluster_id] })}>
            Tải lại danh sách
          </Button>
        </div>
      ) : data ? (
        <LogTable logs={data.logs ?? []} pageScroll
          pagination={{ offset: start - batchOffset, limit: PAGE_SIZE }}
          onTraceClick={(traceId) => navigate(`/search?trace_id=${encodeURIComponent(traceId)}`)}
          onAskAssistant={onAskAssistant} />
      ) : batch.isError ? (
        <div role="alert" className="flex items-center gap-2 text-sm">
          Không tải được trang log.
          <Button variant="outline" size="sm" onClick={() => void batch.refetch()}>Thử lại</Button>
        </div>
      ) : <Skeleton className="h-96" aria-label="Đang tải log" />}
    </section>
  );
}
