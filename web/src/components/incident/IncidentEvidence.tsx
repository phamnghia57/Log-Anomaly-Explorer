import { useState } from "react";
import { Link } from "react-router-dom";
import { LogTable } from "@/components/LogTable";
import { Button } from "@/components/ui/button";
import { getJaegerTraceUrl, type EpisodeEvidence, type IncidentEpisode } from "@/lib/api";
import { useIncidentEvidence } from "@/lib/queries";

const traceLabels: Record<EpisodeEvidence["traces"][number]["status"], string> = {
  available: "Có trace",
  not_found: "Không tìm thấy trace, có thể đã hết hạn lưu trữ",
  unavailable: "Jaeger chưa khả dụng",
  unconfigured: "Chưa cấu hình kiểm tra Jaeger",
};

function searchHref({ window_from, window_to }: Pick<EpisodeEvidence, "window_from" | "window_to">,
  service?: string, traceId?: string) {
  const from = Date.parse(window_from);
  // Search's upper bound is inclusive, while episode evidence uses an exclusive end.
  const to = Date.parse(window_to) - 1;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) return null;
  const params = new URLSearchParams({ from: new Date(from).toISOString(), to: new Date(to).toISOString() });
  if (service) params.set("service", service);
  if (traceId) params.set("trace_id", traceId);
  return `/search?${params}`;
}

export function IncidentEvidence({ clusterId, episode, service }: {
  clusterId: string;
  episode: IncidentEpisode;
  service?: string;
}) {
  const [isOpen, setOpen] = useState(false);
  const query = useIncidentEvidence(clusterId, episode.episode_id, isOpen);
  const evidence = query.data;
  const search = searchHref(evidence ?? episode, service);

  return (
    <details className="rounded-xl border bg-card p-4" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-semibold">Bằng chứng của đợt</summary>
      {isOpen && (
        <div className="mt-3 min-w-0 space-y-3 text-sm">
          {query.isPending && <p role="status" className="text-muted-foreground">Đang tải bằng chứng…</p>}
          {query.isError && (
            <div role="alert" className="flex flex-wrap items-center gap-2">
              <span>Không tải được bằng chứng của đợt.</span>
              <Button type="button" size="sm" variant="outline" onClick={() => void query.refetch()}>Thử lại</Button>
            </div>
          )}
          {evidence && (
            <>
              {evidence.incomplete && <p className="text-muted-foreground">Một phần lịch sử thiếu tham chiếu bằng chứng.</p>}
              {evidence.truncated && <p className="text-muted-foreground">Đang hiển thị mẫu bằng chứng có giới hạn.</p>}
              {evidence.missing_logs > 0 && (
                <p className="text-muted-foreground">Không còn đọc được {evidence.missing_logs} log được tham chiếu, có thể đã hết hạn lưu trữ.</p>
              )}
              {evidence.logs.length ? <LogTable logs={evidence.logs} pageScroll />
                : <p className="text-muted-foreground">Chưa có log mẫu cho đợt này.</p>}
              {evidence.traces.length ? (
                <ul aria-label="Trace của đợt" className="space-y-2">
                  {evidence.traces.map(({ trace_id, status }) => {
                    const traceSearch = searchHref(evidence, service, trace_id);
                    const jaeger = status !== "not_found" ? getJaegerTraceUrl(trace_id) : null;
                    return (
                      <li key={trace_id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="break-all font-mono">{trace_id}</span>
                        <span className="text-xs text-muted-foreground">{traceLabels[status]}</span>
                        {traceSearch && <Link to={traceSearch} className="underline">Tìm log theo trace</Link>}
                        {jaeger && <a href={jaeger} target="_blank" rel="noreferrer" className="underline">Mở Jaeger</a>}
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="text-muted-foreground">Chưa có trace mẫu cho đợt này.</p>}
            </>
          )}
          {!query.isPending && search && <Link to={search} className="underline">Tìm kiếm mở rộng theo service và thời gian</Link>}
        </div>
      )}
    </details>
  );
}
