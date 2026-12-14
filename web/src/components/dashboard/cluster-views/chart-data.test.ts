import { describe, expect, it } from "vitest";
import { buildHeatmap, buildRadar, RADAR_GEOMETRY } from "./chart-data";
import type { DashboardCluster } from "./types";

const baseTime = Date.parse("2026-12-03T00:00:00Z");
const at = (minutes: number) => new Date(baseTime + minutes * 60_000).toISOString();

const first: DashboardCluster = {
  cluster_id: "c1", score: 0, status: "normal", first_seen: at(0), last_seen: at(0),
  log_ids: [], trace_ids: [],
};

describe("buildHeatmap", () => {
  it("groups cells by service and pattern and retains the actual highest-scoring cluster", () => {
    const timeout = { ...first, service: "web", signature: "Timeout" };
    const winner: DashboardCluster = {
      ...timeout, cluster_id: "winner", status: "anomalous", score: 8, logs_total: 12,
    };
    const data = buildHeatmap([
      { ...timeout, score: 2, status: "alerted", logs_total: 99, last_seen: at(1) },
      winner,
      { ...winner, cluster_id: "older", last_seen: at(-1) },
      { ...first, cluster_id: "mobile", service: "mobile", signature: "Validation" },
      { ...first, service: "  ", signature: "Missing service" },
      { ...first, service: "web", signature: "Missing score", score: NaN },
    ]);

    expect(data.patterns).toEqual(["Timeout", "Validation"]);
    expect(data.rows.map(({ service }) => service)).toEqual(["mobile", "web"]);
    expect(data.rows[1].cells.get("Timeout")).toBe(winner);
    expect(data.others.get("winner")?.map((c) => c.cluster_id)).toEqual(["c1", "older"]);
    expect(data.rows[0].cells.get("Timeout")).toBeUndefined();
    expect(data.rows[0].cells.get("Validation")?.score).toBe(0);
    expect(data.omitted).toBe(2);
  });

  it("reports unavailable data without inventing service or pattern labels", () => {
    expect(buildHeatmap([first, { ...first, service: "web" }])).toEqual({ patterns: [], rows: [], others: new Map(), omitted: 2 });
  });
});

describe("buildRadar", () => {
  it("maps higher scores further out, groups services and increases dot size with log count", () => {
    const plot = buildRadar([
      { ...first, service: "web", score: 0, logs_total: 0, last_seen: at(1) },
      { ...first, cluster_id: "c2", service: "web", score: 8, logs_total: 20, last_seen: at(3) },
      { ...first, cluster_id: "c3", service: "mobile", score: 4, log_ids: ["a", "b"], last_seen: at(2) },
    ]);
    const [mobile, high, zero] = plot.points;
    const distance = ({ x, y }: { x: number; y: number }) => Math.hypot(x - RADAR_GEOMETRY.center, y - RADAR_GEOMETRY.center);

    expect(plot.groups.map(({ service }) => service)).toEqual(["mobile", "web"]);
    expect(plot.maxScore).toBe(8);
    expect(plot.rows.map(({ cluster }) => cluster.cluster_id)).toEqual(["c2", "c3", "c1"]);
    expect(distance(high)).toBeCloseTo(RADAR_GEOMETRY.outer);
    expect(distance(zero)).toBeCloseTo(RADAR_GEOMETRY.inner);
    expect(distance(mobile)).toBeCloseTo((RADAR_GEOMETRY.inner + RADAR_GEOMETRY.outer) / 2);
    expect(mobile.x).toBeGreaterThan(RADAR_GEOMETRY.center);
    expect(high.x).toBeLessThan(RADAR_GEOMETRY.center);
    expect(high.dotRadius).toBeGreaterThan(mobile.dotRadius);
    expect(mobile.dotRadius).toBeGreaterThan(zero.dotRadius);
  });

  it("keeps zero scores plot-able and leaves non-finite scores in the recent list only", () => {
    const plot = buildRadar([first, { ...first, cluster_id: "invalid", score: NaN }]);
    expect(plot.maxScore).toBe(0);
    expect(plot.points).toHaveLength(1);
    expect(plot.points[0].dotRadius).toBe(4);
    expect(plot.rows).toHaveLength(2);
  });
});
