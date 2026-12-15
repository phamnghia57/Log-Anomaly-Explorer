import { useEffect, useMemo, useRef } from "react";
import * as echarts from "echarts/core";
import { LineChart } from "echarts/charts";
import { DataZoomComponent, GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import ReactEChartsCore from "echarts-for-react/esm/core";
import { useTheme } from "next-themes";
import type { ClusterHistoryPoint } from "@/lib/api";
import { getChartTheme } from "@/lib/chart-theme";
import { formatDateTime } from "@/lib/format";

echarts.use([LineChart, DataZoomComponent, GridComponent, TooltipComponent, CanvasRenderer]);

const timeSlider = { id: "history-time-range", left: 44, right: 20, bottom: 6, height: 20 } as const;
const sliderWheelPadding = 4;
const sliderWheelTopPadding = 16;

export function ClusterHistoryChart({ points, compact = false, fillHeight = false }: {
  points: readonly ClusterHistoryPoint[];
  compact?: boolean;
  fillHeight?: boolean;
}) {
  const { resolvedTheme } = useTheme();
  const chartRef = useRef<ReactEChartsCore>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hasPoints = points.length > 0;

  useEffect(() => {
    if (!fillHeight || !hasPoints) return;
    // The wrapper skips its first debounced resize. A sheet can already have
    // changed height by then, so observe the actual chart host from mount.
    const host = chartRef.current?.getEchartsInstance()?.getDom();
    if (!host) return;
    const observer = new ResizeObserver(() => {
      const chart = chartRef.current?.getEchartsInstance();
      if (!chart || chart.isDisposed() || !host.clientWidth || !host.clientHeight) return;
      if (chart.getWidth() !== host.clientWidth || chart.getHeight() !== host.clientHeight) {
        chart.resize({ width: "auto", height: "auto" });
      }
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [fillHeight, hasPoints]);

  useEffect(() => {
    const container = containerRef.current;
    if (compact || !hasPoints || !container) return;
    const panTimeRange = (event: WheelEvent) => {
      const chart = chartRef.current?.getEchartsInstance();
      if (!chart || event.ctrlKey) return;
      const bounds = chart.getDom().getBoundingClientRect();
      const distanceFromBottom = bounds.bottom - event.clientY;
      if (event.clientX < bounds.left + timeSlider.left - sliderWheelPadding
        || event.clientX > bounds.right - timeSlider.right + sliderWheelPadding
        || distanceFromBottom < timeSlider.bottom - sliderWheelPadding
        || distanceFromBottom > timeSlider.bottom + timeSlider.height + sliderWheelTopPadding) return;

      const ranges = chart.getOption().dataZoom as { start: number; end: number }[] | undefined;
      const range = ranges?.[0];
      const sliderWidth = bounds.width - timeSlider.left - timeSlider.right;
      if (!range || sliderWidth <= 0) return;
      const width = range.end - range.start;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (!delta) return;
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? sliderWidth : 1;
      const start = Math.min(100 - width, Math.max(0, range.start + delta * unit / sliderWidth * width));
      // Giữ thao tác cuộn trong vùng slider ngay cả khi khoảng chọn đã chạm mép.
      event.preventDefault();
      if (Math.abs(start - range.start) < 0.001) return;
      chart.dispatchAction({ type: "dataZoom", dataZoomId: timeSlider.id, start, end: start + width });
    };
    container.addEventListener("wheel", panTimeRange, { passive: false });
    return () => container.removeEventListener("wheel", panTimeRange);
  }, [compact, hasPoints]);

  const chartTheme = getChartTheme(resolvedTheme);
  const option = useMemo(() => {
    const { axis, colors, surface, tooltip, zoom } = chartTheme;
    const sorted = [...points].sort((a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at));
    return {
      animation: false,
      grid: compact
        ? { left: 4, right: 4, top: 6, bottom: 4 }
        : { left: 12, right: 20, top: 22, bottom: 64, containLabel: true },
      tooltip: {
        show: !compact,
        ...tooltip, trigger: "axis", axisPointer: { type: "cross", lineStyle: { color: "#8e8e96", type: "dashed" } },
        formatter: (items: { data: [string, number, ClusterHistoryPoint["status"]] }[]) => {
          const point = items[0]?.data;
          return point ? `${formatDateTime(point[0])}<br/>Anomaly score: <b>${point[1].toFixed(2)}</b> · ${point[2]}` : "";
        },
      },
      xAxis: { ...axis, show: !compact, type: "time", boundaryGap: ["3%", "3%"], splitNumber: compact ? 3 : 7,
        axisLabel: { ...axis.axisLabel, hideOverlap: true }, splitLine: { show: false } },
      yAxis: { ...axis, show: !compact, type: "value", min: 0, scale: true, splitNumber: 4 },
      // Dùng thanh zoom để biểu đồ không chặn thao tác cuộn trang hoặc panel.
      dataZoom: compact ? [] : [
        { ...zoom, ...timeSlider, type: "slider", filterMode: "none", showDetail: false },
      ],
      series: [{ name: "Anomaly score", type: "line", smooth: false, connectNulls: false, silent: compact,
        data: sorted.map((p) => [p.recorded_at, p.score, p.status]),
        symbol: "circle", symbolSize: 5, showSymbol: compact ? sorted.length === 1 : sorted.length <= 20,
        lineStyle: { width: compact ? 1.5 : 2, color: colors.line },
        itemStyle: { color: (p: { data: [string, number, ClusterHistoryPoint["status"]] }) => colors[p.data[2]],
          borderColor: surface, borderWidth: 1 },
        areaStyle: { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: `${colors.line}26` }, { offset: 1, color: `${colors.line}00` },
        ]) }, emphasis: { scale: 1.5 },
      }],
    };
  }, [points, compact, chartTheme]);
  if (!hasPoints) return null;
  // Size containment keeps the previous canvas height from blocking a smaller viewport.
  return <div ref={containerRef} className={fillHeight ? "flex min-w-0 flex-1 flex-col" : "min-w-0"} role="img" aria-label="Anomaly score history">
    <ReactEChartsCore ref={chartRef} echarts={echarts} option={option} autoResize={!fillHeight}
      style={fillHeight ? { flex: 1, minHeight: 180, height: "auto", contain: "size" } : { height: compact ? 40 : 360, width: "100%" }} />
    {!compact && <p className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground"><span className="inline-block h-0.5 w-4" style={{ backgroundColor: chartTheme.colors.line }} />Anomaly score<span className="ml-auto text-right">Kéo thanh để phóng to thời gian · Lăn trên thanh để dịch</span></p>}
  </div>;
}
