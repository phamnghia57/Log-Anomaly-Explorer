import { useId, useMemo } from "react";
import { HandlingBadge, HandlingLegend } from "@/components/incident/HandlingBadge";
import { ownership } from "@/lib/incident-ownership";
import { ClusterStatusBadge } from "@/components/StatusBadge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CLUSTER_STATUS_STYLES } from "@/lib/cluster-status-style";
import { formatDateTime, formatRelative } from "@/lib/format";
import { buildRadar, RADAR_GEOMETRY, radarPosition } from "./chart-data";
import type { ClusterViewProps } from "./types";

const { center, inner, outer, focusStrokeWidth } = RADAR_GEOMETRY;
const ringRadii = Array.from({ length: 5 }, (_, index) => inner + (outer - inner) * index / 4);

export function ClusterRadarView({ clusters, onSelect }: ClusterViewProps) {
  const { groups, points, rows, maxScore } = useMemo(() => buildRadar(clusters), [clusters]);
  const clipId = useId();

  return (
    <div className="grafana-panel grid min-w-0 gap-5 rounded-xl border bg-card p-4 xl:grid-cols-[minmax(0,3fr)_minmax(14rem,2fr)]">
      <div className="min-w-0 space-y-3">
        {points.length > 0 ? (
          <svg viewBox="0 0 400 400" role="group" aria-label="Radar phân bố cụm"
            className="mx-auto block w-full max-w-[27rem]">
            <defs>
              {points.map(({ cluster, pointClip }, index) => pointClip && (
                <clipPath key={cluster.cluster_id} id={`${clipId}-${index}`}>
                  <polygon points={pointClip} />
                </clipPath>
              ))}
            </defs>
            <g aria-hidden="true">
              {ringRadii.map((radius) => (
                <circle key={radius} cx={center} cy={center} r={radius} className="fill-none stroke-border" />
              ))}
              {groups.map(({ service, start, middle, number }) => {
                const from = radarPosition(start, inner);
                const to = radarPosition(start, outer);
                const label = radarPosition(middle, outer + 17);
                return (
                  <g key={service}>
                    {groups.length > 1 && (
                      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="stroke-border" strokeDasharray="3 4" />
                    )}
                    <text x={label.x} y={label.y} textAnchor="middle" dominantBaseline="central"
                      className="fill-muted-foreground font-mono text-[10px]">{number}</text>
                  </g>
                );
              })}
            </g>
            {points.map(({ cluster, service, logCount, seenAt, x, y, dotRadius, hitRadius, focusRadius, pointClip }, index) => {
              const pattern = cluster.signature || cluster.cluster_id;
              const handling = cluster.handling && ownership(cluster.handling);
              return (
                <Tooltip key={cluster.cluster_id}>
                  <TooltipTrigger asChild>
                    <g
                      role="button"
                      tabIndex={0}
                      aria-haspopup="dialog"
                      aria-label={`Xem chấm ${pattern} · ${service}`}
                      aria-description={handling?.summary}
                      clipPath={pointClip ? `url(#${clipId}-${index})` : undefined}
                      className={`group/point cursor-pointer outline-none ${CLUSTER_STATUS_STYLES[cluster.status]}`}
                      onClick={(event) => {
                        event.currentTarget.focus({ preventScroll: true });
                        onSelect(cluster.cluster_id, event.currentTarget);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          onSelect(cluster.cluster_id, event.currentTarget);
                        }
                      }}
                    >
                      <circle cx={x} cy={y} r={hitRadius} className="fill-transparent" />
                      <circle cx={x} cy={y} r={dotRadius} className="fill-current" pointerEvents="none" />
                      {handling && <circle cx={x} cy={y} r={dotRadius + 1.5} strokeWidth={1.5} pointerEvents="none"
                        className={"fill-none stroke-current " + handling.color} />}
                      <circle cx={x} cy={y} r={focusRadius} strokeWidth={focusStrokeWidth} pointerEvents="none"
                        className="fill-none stroke-transparent group-hover/point:stroke-current group-focus-visible/point:stroke-current" />
                    </g>
                  </TooltipTrigger>
                  <TooltipContent sideOffset={4}>
                    <div className="min-w-0 space-y-1">
                      <p className="break-words font-mono">{pattern}</p>
                      <p>{service}</p>
                      {handling && <p>{handling.summary}</p>}
                      <p>Score {cluster.score.toFixed(2)} · Số log {logCount?.toLocaleString("vi-VN") ?? "—"}</p>
                      <p>Gần nhất {Number.isFinite(seenAt) ? formatDateTime(cluster.last_seen) : "chưa có dữ liệu"}</p>
                    </div>
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </svg>
        ) : (
          <div className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
            Không đủ dữ liệu score để vẽ Radar.
          </div>
        )}
        <div className="space-y-2 text-xs text-muted-foreground" aria-label="Chú giải Radar">
          {points.length > 0 && (
            <>
              <p>Score càng cao, chấm càng xa tâm. Vòng trong là 0, vòng ngoài là {maxScore.toFixed(2)}. Chấm lớn hơn nghĩa là nhiều log hơn.</p>
              <ul className="flex flex-wrap gap-2" aria-label="Nhóm theo Service">
                {groups.map(({ service, number }) => (
                  <li key={service} className="flex max-w-full items-center gap-1.5 rounded bg-muted px-2 py-1">
                    <span className="font-mono text-foreground">{number}</span>
                    <span className="break-all font-mono">{service}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <ul className="flex flex-wrap gap-2" aria-label="Màu trạng thái">
            <li><ClusterStatusBadge status="normal" /></li>
            <li><ClusterStatusBadge status="anomalous" /></li>
            <li><ClusterStatusBadge status="alerted" /></li>
          </ul>
          {clusters.some((c) => c.handling) && <HandlingLegend radar />}
          {points.length > 0 && points.length < rows.length && (
            <p role="status">{rows.length - points.length} cụm thiếu score hợp lệ, vẫn xem được trong danh sách.</p>
          )}
        </div>
      </div>
      <section className="min-w-0 space-y-3" aria-labelledby="radar-recent-title">
        <h3 id="radar-recent-title" className="text-sm font-semibold">Cụm gần nhất</h3>
        <ul className="max-h-[28rem] space-y-2 overflow-y-auto p-1" aria-label="Cụm gần nhất">
          {rows.map(({ cluster, service, logCount, seenAt }) => {
            const pattern = cluster.signature || cluster.cluster_id;
            return (
              <li key={cluster.cluster_id}>
                <button type="button" aria-haspopup="dialog" aria-label={`Mở cụm ${pattern}`}
                  className="block w-full cursor-pointer rounded-lg border bg-background/40 px-3 py-2 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={(event) => onSelect(cluster.cluster_id, event.currentTarget)}>
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <ClusterStatusBadge status={cluster.status} />
                    <span className="text-xs text-muted-foreground">
                      {Number.isFinite(seenAt) ? formatRelative(cluster.last_seen) : "Chưa rõ thời điểm"}
                    </span>
                  </span>
                  <HandlingBadge incident={cluster.handling} available={cluster.incidentAvailable} />
                  <span className="mt-1 block break-words font-mono text-xs">{pattern}</span>
                  <span className="mt-1 block break-words text-xs text-muted-foreground">
                    {service} · Score {Number.isFinite(cluster.score) ? cluster.score.toFixed(2) : "—"} · {logCount?.toLocaleString("vi-VN") ?? "—"} log
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
