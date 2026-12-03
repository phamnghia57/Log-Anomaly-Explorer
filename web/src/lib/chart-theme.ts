const palettes = {
  light: {
    line: "#166534", anomalous: "#a16207", alerted: "#b91c1c",
    label: "#52525b", grid: "#18181b1a", surface: "#ffffff",
    tooltipBackground: "#ffffff", tooltipBorder: "#d4d4d8", tooltipText: "#18181b",
    zoomBackground: "#f4f4f5", zoomBorder: "#d4d4d8", zoomHandle: "#71717a", zoomArea: "#e4e4e7",
  },
  dark: {
    line: "#73bf69", anomalous: "#fade2a", alerted: "#f2495c",
    label: "#a6a6af", grid: "#ffffff0d", surface: "#18181b",
    tooltipBackground: "#202024", tooltipBorder: "#44444b", tooltipText: "#ededf0",
    zoomBackground: "#101012", zoomBorder: "#343438", zoomHandle: "#8e8e96", zoomArea: "#303035",
  },
};

function buildChartTheme(palette: (typeof palettes)[keyof typeof palettes]) {
  return {
    colors: { line: palette.line, normal: palette.line, anomalous: palette.anomalous, alerted: palette.alerted },
    surface: palette.surface,
    axis: {
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: palette.label, fontSize: 11, margin: 12 },
      splitLine: { lineStyle: { color: palette.grid, width: 1 } },
    },
    tooltip: {
      backgroundColor: palette.tooltipBackground,
      borderColor: palette.tooltipBorder,
      borderWidth: 1,
      textStyle: { color: palette.tooltipText, fontSize: 12 },
      confine: true,
      extraCssText: "border-radius:4px;padding:10px 14px;box-shadow:0 8px 24px #0006;",
    },
    zoom: {
      borderColor: palette.zoomBorder,
      backgroundColor: palette.zoomBackground,
      fillerColor: `${palette.line}20`,
      handleStyle: { color: palette.zoomHandle },
      dataBackground: { lineStyle: { color: palette.zoomHandle }, areaStyle: { color: palette.zoomArea } },
      selectedDataBackground: { lineStyle: { color: palette.line }, areaStyle: { color: `${palette.line}30` } },
      textStyle: { color: palette.label },
    },
  };
}

const lightTheme = buildChartTheme(palettes.light);
const darkTheme = buildChartTheme(palettes.dark);

export function getChartTheme(resolvedTheme: string | undefined) {
  return resolvedTheme === "dark" ? darkTheme : lightTheme;
}
