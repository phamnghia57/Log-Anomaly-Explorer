import * as echarts from "echarts/core";
import { BarChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import ReactEChartsCore from "echarts-for-react/esm/core";
import { useTheme } from "next-themes";
import type { SearchAggregations } from "@/lib/api";
import { getChartTheme } from "@/lib/chart-theme";

echarts.use([BarChart, GridComponent, TooltipComponent, CanvasRenderer]);

export function SearchAggregationsChart({ data }: { data: SearchAggregations }) {
  const { resolvedTheme } = useTheme();
  const { axis, colors, tooltip } = getChartTheme(resolvedTheme);
  if (!data.histogram.length) {
    return <p className="py-4 text-sm text-muted-foreground">Chưa có dữ liệu trong khoảng thời gian này.</p>;
  }
  const option = {
    grid: { left: 40, right: 12, top: 18, bottom: 65 },
    tooltip: { ...tooltip, trigger: "axis" },
    xAxis: { ...axis, type: "category", data: data.histogram.map((v) => v.time), axisLabel: { ...axis.axisLabel, rotate: 40, hideOverlap: true } },
    yAxis: { ...axis, type: "value", minInterval: 1 },
    series: [{ type: "bar", name: "Logs", data: data.histogram.map((v) => v.count), barMaxWidth: 28, itemStyle: { color: colors.line } }],
  };
  return <ReactEChartsCore echarts={echarts} option={option} style={{ height: 280 }} />;
}
