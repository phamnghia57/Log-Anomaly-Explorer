import { describe, expect, it } from "vitest";
import { buildHeatmap } from "./chart-data";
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
    expect(data.rows[0].cells.get("Timeout")).toBeUndefined();
    expect(data.rows[0].cells.get("Validation")?.score).toBe(0);
    expect(data.omitted).toBe(2);
  });

  it("reports unavailable data without inventing service or pattern labels", () => {
    expect(buildHeatmap([first, { ...first, service: "web" }])).toEqual({ patterns: [], rows: [], omitted: 2 });
  });
});
