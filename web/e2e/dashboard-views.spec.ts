import { expect, test, type Page } from "@playwright/test";

async function mockDashboard(page: Page, count = 14) {
  const now = Date.now();
  const since = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const clusters = Array.from({ length: count + 1 }, (_, index) => ({
    cluster_id: `c${index + 1}`,
    service: index === count ? "demo-mobile" : "demo-web",
    status: index === count ? "normal" : "anomalous",
    signature: `Pattern ${index + 1}`,
    score: count + 1 - index,
    first_seen: since(5),
    last_seen: since(1),
    log_ids: ["first", "second"],
    trace_ids: ["trace"],
  }));
  const requests = { list: 0, history: 0 };
  await page.route("**/api/auth/refresh", (route) => route.fulfill({ json: {
    token: "dashboard-test", session_id: "dashboard-session", expires_at: new Date(now + 3_600_000).toISOString(),
  } }));
  await page.route("**/api/clustering/health", (route) => route.fulfill({ json: { last_processed_at: null } }));
  await page.route(/\/api\/clusters(?:[/?].*)?$/, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/clusters") {
      requests.list++;
      return route.fulfill({ json: { total: clusters.length, clusters } });
    }
    requests.history++;
    const id = path.split("/")[3];
    const points = id === `c${count}` ? [] : [0, 7].map((score, i) => ({
      cluster_id: id, score, status: "anomalous", recorded_at: since(i ? 1 : 3),
    }));
    return route.fulfill({ json: { cluster_id: id, points } });
  });
  return { requests, clusterCount: clusters.length };
}

test("sorts the table by score, log count and recency and opens a cluster from any cell", async ({ page }) => {
  await mockDashboard(page, 4);
  const now = Date.now();
  const clusters = [
    { cluster_id: "c1", signature: "Pattern 1", status: "anomalous", score: 12, logs_total: 2, age: 3 },
    { cluster_id: "c2", signature: "Pattern 2", status: "normal", score: 1, logs_total: 20, age: 2 },
    { cluster_id: "c3", signature: "Pattern 3", status: "alerted", score: 7, logs_total: 3, age: 1 },
  ].map(({ age, ...cluster }) => ({
    ...cluster, service: "demo-web", log_ids: ["first"], trace_ids: [],
    first_seen: new Date(now - 600_000).toISOString(),
    last_seen: new Date(now - age * 60_000).toISOString(),
  }));
  await page.route(/\/api\/clusters(?:\?.*)?$/, (route) =>
    route.fulfill({ json: { total: clusters.length, clusters } }),
  );
  await page.goto("/?view=table");
  const table = page.getByRole("table", { name: "Bảng cụm bất thường" });
  const patterns = table.getByRole("button", { name: /^Mở cụm Pattern / });
  const score = table.getByRole("columnheader", { name: "Score", exact: true });

  await expect(score).toHaveAttribute("aria-sort", "descending");
  await expect(patterns).toHaveText(["Pattern 1", "Pattern 3", "Pattern 2"]);
  await score.getByRole("button").press("Enter");
  await expect(score).toHaveAttribute("aria-sort", "ascending");
  await expect(patterns).toHaveText(["Pattern 2", "Pattern 3", "Pattern 1"]);
  await table.getByRole("button", { name: "Số log" }).click();
  await expect(patterns).toHaveText(["Pattern 2", "Pattern 3", "Pattern 1"]);
  await table.getByRole("button", { name: "Số log" }).click();
  await expect(patterns).toHaveText(["Pattern 1", "Pattern 3", "Pattern 2"]);
  await table.getByRole("button", { name: "Gần nhất" }).click();
  await expect(patterns).toHaveText(["Pattern 3", "Pattern 2", "Pattern 1"]);

  const alerted = table.getByRole("row").filter({ has: page.getByRole("button", { name: "Mở cụm Pattern 3" }) });
  const anomalous = table.getByRole("row").filter({ has: page.getByRole("button", { name: "Mở cụm Pattern 1" }) });
  const normal = table.getByRole("row").filter({ has: page.getByRole("button", { name: "Mở cụm Pattern 2" }) });
  await expect(alerted.getByRole("cell", { name: "Alerted" })).toHaveClass(/border-l-red-500/);
  await expect(anomalous.getByRole("cell", { name: "Anomalous" })).toHaveClass(/border-l-amber-400/);
  await expect(normal.getByRole("cell", { name: "Normal" })).toHaveClass(/border-l-transparent/);
  await expect(alerted.locator("canvas")).toBeVisible();

  await alerted.getByRole("cell", { name: "demo-web" }).click();
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
  await expect(detail.getByText("c3", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(alerted.getByRole("button", { name: "Mở cụm Pattern 3" })).toBeFocused();
});

test("renders service-by-pattern cells from the highest-scoring clusters and reports missing data", async ({ page }) => {
  await mockDashboard(page, 5);
  const lastSeen = new Date(Date.now() - 60_000).toISOString();
  let clusters = [
    { cluster_id: "winner", service: "demo-web", signature: "Timeout", score: 8.5, status: "anomalous", logs_total: 12 },
    { cluster_id: "lower", service: "demo-web", signature: "Timeout", score: 4, status: "alerted", logs_total: 99 },
    { cluster_id: "zero", service: "demo-mobile", signature: "Timeout", score: 0, status: "normal", logs_total: 0 },
    { cluster_id: "alert", service: "demo-mobile", signature: "Runtime", score: 9, status: "alerted", logs_total: 7 },
    { cluster_id: "legacy", service: "", signature: "Legacy pattern", score: 2, status: "normal", logs_total: 1 },
  ].map((cluster) => ({ ...cluster, first_seen: lastSeen, last_seen: lastSeen, trace_ids: [] }));
  await page.route(/\/api\/clusters(?:\?.*)?$/, (route) =>
    route.fulfill({ json: { total: clusters.length, clusters } }),
  );
  await page.goto("/?view=heatmap");

  const heatmap = page.getByRole("table", { name: "Heatmap Service × Pattern" });
  await expect(heatmap.getByRole("rowheader")).toHaveText(["demo-mobile", "demo-web"]);
  await expect(heatmap.getByRole("columnheader")).toHaveText(["Service / Pattern", "Runtime", "Timeout"]);
  const legend = page.getByRole("list", { name: "Chú giải màu Heatmap" });
  for (const status of ["Normal", "Anomalous", "Alerted", "Không có cụm"]) {
    await expect(legend.getByText(status, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole("status").filter({ hasText: "1 cụm thiếu" })).toBeVisible();

  const winner = heatmap.getByRole("button", { name: "Mở cụm Timeout · demo-web" });
  await expect(winner).toHaveText("12");
  await expect(winner).toHaveClass(/bg-amber-100/);
  await expect(heatmap.getByRole("button", { name: "Mở cụm Runtime · demo-mobile" })).toHaveClass(/bg-red-100/);
  await expect(heatmap.getByRole("button", { name: "Mở cụm Timeout · demo-mobile" })).toHaveText("0");
  await expect(heatmap.getByLabel("Không có cụm")).toHaveText("—");

  await winner.hover();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toContainText("Timeout");
  await expect(tooltip).toContainText("Score 8.50");
  await expect(tooltip).toContainText("Số log 12");
  await expect(tooltip).toContainText("Gần nhất");
  await winner.click();
  await expect(page.getByRole("dialog", { name: "Chi tiết cụm" }).getByText("winner", { exact: true })).toBeVisible();

  clusters = clusters.filter((cluster) => cluster.cluster_id === "legacy");
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "Không đủ dữ liệu để dựng Heatmap" })).toBeVisible();
  await expect(heatmap).toHaveCount(0);
});
