import { expect, test, type Page } from "@playwright/test";
import type { ClusterHistoryPoint, ClusterRecord, IncidentAction, IncidentEpisode, IncidentHandling } from "../src/lib/api";

const STORAGE_KEY = "lae-dashboard-cluster-view";

const triagePath = /\/api\/clusters\/triage(?:\?.*)?$/;

function triageResponse(clusters: ClusterRecord[], params: URLSearchParams,
  incidents = new Map<string, IncidentEpisode>(), incidentAvailable = true) {
  const mode = params.get("mode");
  const rows = clusters
    .filter((cluster) => cluster.last_seen >= (params.get("since") ?? ""))
    .map((cluster) => {
      const episode = incidents.get(cluster.cluster_id);
      const handling: IncidentHandling | null = !incidentAvailable ? null : episode
        ? { episode_id: episode.episode_id, status: episode.status, resolved_at: episode.resolved_at ?? null }
        : cluster.status === "normal" ? null : { episode_id: cluster.cluster_id + ":1", status: "open", resolved_at: null };
      return { ...cluster, handling };
    })
    .filter(({ handling }) => mode === "all" || (mode === "resolved"
      ? handling?.status === "resolved" : handling && handling.status !== "resolved"));
  const detectionCounts: Record<string, number> = {};
  const serviceCounts: Record<string, number> = {};
  const matching = rows.filter((row) => {
    const service = row.service || "unknown";
    const statusMatches = !params.has("status") || row.status === params.get("status");
    const serviceMatches = !params.has("service") || service === params.get("service");
    if (statusMatches) serviceCounts[service] = (serviceCounts[service] ?? 0) + 1;
    if (serviceMatches) detectionCounts[row.status] = (detectionCounts[row.status] ?? 0) + 1;
    return statusMatches && serviceMatches;
  });
  const field = params.get("sort") ?? (mode === "all" ? "score" : mode === "resolved" ? "resolved_at" : "last_seen");
  const value = (row: typeof rows[number]) => field === "score" ? row.score
    : field === "logs" ? row.logs_total ?? row.log_ids?.length ?? 0
    : Date.parse(field === "resolved_at" ? row.handling?.resolved_at ?? "" : row.last_seen);
  matching.sort((a, b) => {
    const priority = mode === "needs_attention"
      ? Number(a.handling?.status !== "open") - Number(b.handling?.status !== "open") : 0;
    return priority || (params.get("direction") === "asc" ? 1 : -1) * (value(a) - value(b))
      || a.cluster_id.localeCompare(b.cluster_id);
  });
  const offset = Number(params.get("offset") ?? 0);
  return {
    total: matching.length, clusters: matching.slice(offset, offset + Number(params.get("limit") ?? 25)),
    detection_counts: detectionCounts, service_counts: serviceCounts, incident_available: incidentAvailable,
  };
}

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
  const requests = { list: 0, history: 0, triage: 0 };
  const state = { lastProcessedAt: null as string | null, failList: false, failTriage: false };
  const incidents = new Map<string, IncidentEpisode>();
  const histories = new Map<string, ClusterHistoryPoint[]>();
  const historyRequests = new Map<string, number>();
  const historyFailures = new Set<string>();
  await page.route("**/api/auth/refresh", (route) => route.fulfill({ json: {
    token: "dashboard-test", session_id: "dashboard-session", expires_at: new Date(now + 3_600_000).toISOString(),
  } }));
  await page.route("**/api/clustering/health", (route) =>
    route.fulfill({ json: { last_processed_at: state.lastProcessedAt } }),
  );
  await page.route(/\/api\/clusters(?:[/?].*)?$/, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/clusters") {
      requests.list++;
      if (state.failList) return route.fulfill({ status: 503, body: "Test list failure" });
      return route.fulfill({ json: { total: clusters.length, clusters } });
    }
    requests.history++;
    const id = path.split("/")[3];
    historyRequests.set(id, (historyRequests.get(id) ?? 0) + 1);
    if (historyFailures.has(id)) return route.fulfill({ status: 503, body: "Test history failure" });
    const points = histories.get(id) ?? (id === `c${count}` ? [] : [0, 7].map((score, i) => ({
      cluster_id: id, score, status: "anomalous", recorded_at: since(i ? 1 : 3),
    })));
    return route.fulfill({ json: { cluster_id: id, points } });
  });
  await page.route("**/api/clusters/triage/assignees", (route) =>
    route.fulfill({ json: { viewer: "admin", usernames: ["admin", "linh"] } }));
  await page.route(triagePath, (route) => {
    requests.triage++;
    if (state.failList) return route.fulfill({ status: 503 });
    const { searchParams } = new URL(route.request().url());
    if (state.failTriage && searchParams.get("mode") !== "all") {
      return route.fulfill({ status: 503, json: { error: "incident_storage_unavailable" } });
    }
    return route.fulfill({ json: triageResponse(clusters as ClusterRecord[], searchParams, incidents, !state.failTriage) });
  });
  return { requests, clusters, histories, historyRequests, historyFailures, state, incidents };
}

async function turnOffAutoRefresh(page: Page) {
  await page.getByRole("combobox", { name: "Tự động làm mới" }).click();
  await page.getByRole("option", { name: "Tự làm mới: Tắt", exact: true }).click();
}

test("remembers auto-refresh and refreshes the cluster list on demand", async ({ page }) => {
  await page.clock.install();
  const { requests, clusters } = await mockDashboard(page, 2);
  await page.route(/\/api\/search(?:\?.*)?$/, (route) => route.fulfill({
    json: { total: 0, results: [] },
  }));
  await page.route(/\/api\/search\/aggregations(?:\?.*)?$/, (route) => route.fulfill({
    json: { histogram: [], levels: [], services: [] },
  }));
  await page.goto("/");
  const autoRefresh = page.getByRole("combobox", { name: "Tự động làm mới" });
  const refreshNow = page.getByRole("button", { name: "Làm mới ngay" });
  await expect(autoRefresh).toHaveText("Tự làm mới: 30 giây");
  await turnOffAutoRefresh(page);
  await page.getByRole("tab", { name: "Table" }).click();
  await expect(autoRefresh).toHaveText("Tự làm mới: Tắt");

  await page.getByRole("link", { name: "Search log", exact: true }).click();
  await expect(page).toHaveURL(/\/search/);
  await page.getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(autoRefresh).toHaveText("Tự làm mới: Tắt");
  await page.reload();
  await expect(autoRefresh).toHaveText("Tự làm mới: Tắt");
  await expect(page.getByRole("button", { name: /^Mở cụm Pattern 1/ })).toBeVisible();
  await expect(refreshNow).toBeEnabled();

  const listBeforeRefresh = requests.list;
  await page.clock.fastForward(31_000);
  expect(requests.list).toBe(listBeforeRefresh);
  clusters[0].signature = "Updated by manual refresh";
  await refreshNow.click();
  await expect(page.getByRole("button", { name: /^Mở cụm Updated by manual refresh/ })).toBeVisible();
  expect(requests.list).toBe(listBeforeRefresh + 1);
  await expect(autoRefresh).toHaveText("Tự làm mới: Tắt");
});

test("fits the cluster preview and its action after resizing the viewport", async ({ page }) => {
  await mockDashboard(page, 2);
  await page.goto("/?view=table");
  await page.getByRole("button", { name: "Mở cụm Pattern 1", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
  const canvas = detail.getByRole("img", { name: "Anomaly score history" }).locator("canvas");
  const action = detail.getByRole("link", { name: "Xem chi tiết đầy đủ" });
  await expect(canvas).toBeVisible();

  for (const size of [{ width: 1280, height: 600 }, { width: 390, height: 740 }]) {
    await page.setViewportSize(size);
    await expect.poll(() => detail.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
    await expect(action).toBeInViewport({ ratio: 1 });
    await expect.poll(() => canvas.evaluate((el) => el.getBoundingClientRect().bottom))
      .toBeLessThan(size.height - 48);
  }
});

test("switches all views and reuses the same cluster preview history", async ({ page }) => {
  await page.clock.setFixedTime(new Date());
  const { requests, historyRequests } = await mockDashboard(page);
  await page.addInitScript((key) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, "radar");
  }, STORAGE_KEY);
  await page.goto("/?keep=1&view=table");
  const section = page.getByRole("region", { name: "Cụm bất thường" });
  await expect(section.getByRole("tab", { name: "Table" })).toHaveAttribute("aria-selected", "true");
  await turnOffAutoRefresh(page);
  await section.getByRole("navigation", { name: "Lọc theo trạng thái" }).getByRole("button", { name: /^Anomalous/ }).click();
  await section.getByRole("navigation", { name: "Lọc theo service" }).getByRole("button", { name: /^demo-web/ }).click();
  const listRequests = requests.list;
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });

  for (const [name, visibleCount] of [["Table", 14], ["Card", 14], ["Heatmap", 14], ["Radar", 14]] as const) {
    const tab = section.getByRole("tab", { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    const panel = section.getByRole("tabpanel", { name, exact: true });
    await expect(panel.getByRole("button", { name: /^Mở cụm Pattern / })).toHaveCount(visibleCount);
    if (name === "Table") {
      const headers = panel.getByRole("columnheader");
      await expect(headers.nth(0)).toHaveText("Phát hiện");
      await expect(headers.nth(1)).toHaveText("Xử lý");
      const scroller = panel.locator('[data-slot="table-container"]');
      await expect.poll(() => scroller.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    }
    const open = panel.getByRole("button", { name: /^Mở cụm Pattern 1(?: · demo-web · .+)?$/ });
    await open.click();
    await expect(detail.getByText("c1", { exact: true })).toBeVisible();
    await expect(detail.getByRole("img", { name: "Anomaly score history" })).toBeVisible();
    await expect(detail.getByRole("link", { name: "Xem chi tiết đầy đủ" })).toHaveAttribute("href", "/clusters/c1");
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();
    await expect(open).toBeFocused();
  }

  expect(historyRequests.get("c1")).toBe(1);
  await page.goBack();
  await expect(section.getByRole("tab", { name: "Heatmap" })).toHaveAttribute("aria-selected", "true");
  const heatmap = section.getByRole("table", { name: "Heatmap Service × Pattern" });
  await heatmap.getByRole("button", { name: /^Mở cụm Pattern 1 · demo-web · Anomalous/ }).click();
  await expect(detail.getByText("c1", { exact: true })).toBeVisible();
  await detail.getByRole("button", { name: "Đóng chi tiết cụm" }).click();
  await expect(heatmap.getByRole("button", { name: "Mở cụm Pattern 14 · demo-web" })).toBeVisible();
  await page.goForward();
  await expect(section.getByRole("tab", { name: "Radar" })).toHaveAttribute("aria-selected", "true");
  await section.getByRole("button", { name: "Mở cụm Pattern 14", exact: true }).click();
  await expect(detail.getByText("c14", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(requests.list).toBe(listRequests);
  expect(historyRequests.get("c1")).toBe(1);
  await expect(page).toHaveURL(/\?keep=1&view=radar&status=anomalous&service=demo-web$/);

  await page.reload();
  await expect(section.getByRole("tab", { name: "Radar" })).toHaveAttribute("aria-selected", "true");
  await page.goto("/?keep=2&view=invalid");
  await expect(page).toHaveURL(/\?keep=2&view=radar$/);
});

test("keeps mobile views usable in both themes when storage is blocked", async ({ page }) => {
  await mockDashboard(page, 2);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript((key) => {
    const get = Storage.prototype.getItem;
    const set = Storage.prototype.setItem;
    Storage.prototype.getItem = function (name) {
      if (name === key) throw new Error("Storage is blocked");
      return get.call(this, name);
    };
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new Error("Storage is blocked");
      set.call(this, name, value);
    };
  }, STORAGE_KEY);
  await page.goto("/?view=invalid");
  await expect(page).toHaveURL("/?view=card");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  const section = page.getByRole("region", { name: "Cụm bất thường" });
  await section.getByRole("tab", { name: "Card" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(section.getByRole("tab", { name: "Table" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/?view=table");
  await expect(section.getByRole("table", { name: "Bảng cụm bất thường" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveClass(/\blight\b/);
  await section.getByRole("tab", { name: "Radar" }).click();
  const radar = section.getByRole("group", { name: "Radar phân bố cụm" });
  await expect(radar).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(radar.getByRole("button")).toHaveCount(2);
  const point = radar.getByRole("button", { name: "Xem chấm Pattern 1 · demo-web" });
  await point.hover();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toContainText("Pattern 1");
  await expect(tooltip).toContainText("Score 3.00 · Số log 2");
  await point.click();
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
  await expect(detail.getByText("c1", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(point).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(detail.getByText("c1", { exact: true })).toBeVisible();
});

test("opens the point under the pointer when Radar targets overlap", async ({ page }) => {
  const { clusters } = await mockDashboard(page, 23);
  for (const cluster of clusters) Object.assign(cluster, { service: "demo-web", score: 2 });
  clusters[9].status = "alerted";
  clusters[23].score = 100;
  clusters[23].status = "anomalous";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=radar");
  const radar = page.getByRole("group", { name: "Radar phân bố cụm" });
  await radar.scrollIntoViewIfNeeded();
  await expect(radar.getByRole("button")).toHaveCount(24);
  const adjacentDots = [1, 10].map((number) =>
    radar.getByRole("button", { name: `Xem chấm Pattern ${number} · demo-web`, exact: true }),
  );
  const painted = await Promise.all(adjacentDots.map(async (dot) => {
    await expect(dot).toHaveAttribute("clip-path", /^url\(#.+\)$/);
    return dot.locator("circle.fill-current").evaluate((element) => {
      const circle = element as SVGCircleElement;
      return { x: circle.cx.baseVal.value, y: circle.cy.baseVal.value, r: circle.r.baseVal.value };
    });
  }));
  expect(painted.map(({ r }) => r)).toEqual([10, 10]);
  expect(Math.hypot(painted[0].x - painted[1].x, painted[0].y - painted[1].y)).toBeCloseTo(9.06, 2);
  for (const index of [0, 1]) {
    const other = painted[1 - index];
    const coversOtherCenter = await adjacentDots[index].evaluate((group, { x, y }) => {
      const id = group.getAttribute("clip-path")!.slice(5, -1);
      const clip = document.getElementById(id)?.querySelector("polygon");
      return clip?.isPointInFill(new DOMPoint(x, y));
    }, other);
    expect(coversOtherCenter).toBe(false);
  }
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
  const tooltip = page.getByRole("tooltip");
  const center = await radar.evaluate((element) => {
    const point = new DOMPoint(200, 200).matrixTransform((element as unknown as SVGSVGElement).getScreenCTM()!);
    return { x: point.x, y: point.y };
  });

  for (const number of [1, 10]) {
    await page.mouse.click(center.x, center.y);
    await expect(detail).toBeHidden();
    await expect(tooltip).toBeHidden();
    const point = radar.getByRole("button", { name: `Xem chấm Pattern ${number} · demo-web`, exact: true });
    const { x, y } = await point.locator("circle").first().evaluate((element) => {
      const circle = element as SVGCircleElement;
      const center = new DOMPoint(circle.cx.baseVal.value, circle.cy.baseVal.value).matrixTransform(circle.getScreenCTM()!);
      return { x: center.x, y: center.y };
    });
    await page.mouse.move(x, y);
    await expect(tooltip).toContainText(`Pattern ${number}`);
    await page.mouse.click(x, y);
    await expect(detail.getByText(`c${number}`, { exact: true })).toBeVisible();
    await detail.getByRole("button", { name: "Đóng chi tiết cụm" }).click();
    await expect(detail).toBeHidden();
    await expect(point).toBeFocused();
  }

  await page.keyboard.press("Space");
  await expect(detail.getByText("c10", { exact: true })).toBeVisible();
});

for (const refresh of ["manual", "timer", "heartbeat"] as const) {
  test(`refreshes the preview history after a ${refresh} list update`, async ({ page }) => {
    await page.clock.install();
    const heartbeat = page.waitForResponse("**/api/clustering/health");
    const { clusters, histories, requests, historyRequests, state } = await mockDashboard(page, 1);
    await page.goto("/?view=radar");
    await heartbeat;
    if (refresh === "manual") await turnOffAutoRefresh(page);

    const open = page.getByRole("button", { name: "Mở cụm Pattern 1", exact: true });
    const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
    await open.click();
    await expect(detail.getByText("Chưa có dữ liệu xu hướng trong khoảng thời gian này.")).toBeVisible();

    const score = refresh === "timer" ? clusters[0].score : 42;
    clusters[0].score = score;
    histories.set("c1", [{ cluster_id: "c1", score, status: "anomalous", recorded_at: clusters[0].last_seen }]);
    const listRequests = requests.list;
    if (refresh === "manual") {
      await detail.getByRole("button", { name: "Đóng chi tiết cụm" }).click();
      const refreshNow = page.getByRole("button", { name: "Làm mới ngay" });
      await refreshNow.click();
      await expect.poll(() => requests.list).toBe(listRequests + 1);
      await expect(refreshNow).toBeEnabled();
      await open.click();
    } else {
      if (refresh === "heartbeat") state.lastProcessedAt = new Date().toISOString();
      await page.clock.fastForward(refresh === "heartbeat" ? 5_000 : 30_000);
    }

    await expect(detail.getByText(score.toFixed(2), { exact: true })).toBeVisible();
    await expect(detail.getByRole("img", { name: "Anomaly score history" })).toBeVisible();
    expect(requests.list).toBe(listRequests + 1);
    expect([...historyRequests]).toEqual([["c1", 2]]);
  });
}

test("lets slow history finish and coalesces list updates into one follow-up", async ({ page }) => {
  await page.clock.install();
  const { clusters } = await mockDashboard(page, 1);
  const heartbeat = page.waitForResponse("**/api/clustering/health");
  const initial = Promise.withResolvers<void>();
  const followUp = Promise.withResolvers<void>();
  let historyRequests = 0;
  await page.route("**/api/clusters/c1/history", async (route) => {
    if (++historyRequests === 1) {
      await initial.promise;
      return route.fulfill({ json: { cluster_id: "c1", points: [
        { cluster_id: "c1", score: 7, status: "anomalous", recorded_at: clusters[0].last_seen },
      ] } });
    }
    await followUp.promise;
    return route.fulfill({ json: { cluster_id: "c1", points: [] } });
  });

  try {
    await page.goto("/?view=radar");
    await heartbeat;
    await page.getByRole("combobox", { name: "Tự động làm mới" }).click();
    await page.getByRole("option", { name: "Tự làm mới: 10 giây", exact: true }).click();
    await page.getByRole("button", { name: "Mở cụm Pattern 1", exact: true }).click();
    await expect.poll(() => historyRequests).toBe(1);
    const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
    for (const score of [42, 43]) {
      clusters[0].score = score;
      await page.clock.fastForward(10_000);
      await expect(detail.getByText(score.toFixed(2), { exact: true })).toBeVisible();
      expect(historyRequests).toBe(1);
    }

    initial.resolve();
    await expect.poll(() => historyRequests).toBe(2);
    await expect(detail.getByRole("img", { name: "Anomaly score history" })).toBeVisible();
    followUp.resolve();
    await expect(detail.getByText("Chưa có dữ liệu xu hướng trong khoảng thời gian này.")).toBeVisible();
    expect(historyRequests).toBe(2);
  } finally {
    initial.resolve();
    followUp.resolve();
  }
});

test("drops a queued history refresh when the preview closes", async ({ page }) => {
  await page.clock.install();
  const { clusters, requests, state } = await mockDashboard(page, 1);
  const heartbeat = page.waitForResponse("**/api/clustering/health");
  const initial = Promise.withResolvers<void>();
  const initialFinished = Promise.withResolvers<void>();
  let historyRequests = 0;
  await page.route("**/api/clusters/c1/history", async (route) => {
    if (++historyRequests === 1) {
      await initial.promise;
      await route.fulfill({ json: { cluster_id: "c1", points: [] } }).catch(() => {});
      initialFinished.resolve();
      return;
    }
    return route.fulfill({ json: { cluster_id: "c1", points: [] } });
  });

  try {
    await page.goto("/?view=radar");
    await heartbeat;
    const open = page.getByRole("button", { name: "Mở cụm Pattern 1", exact: true });
    await open.click();
    await expect.poll(() => historyRequests).toBe(1);
    const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
    clusters[0].score = 42;
    state.lastProcessedAt = clusters[0].last_seen;
    await page.clock.fastForward(5_000);
    await expect(detail.getByText("42.00", { exact: true })).toBeVisible();
    expect(historyRequests).toBe(1);

    await detail.getByRole("button", { name: "Đóng chi tiết cụm" }).click();
    await expect(detail).toBeHidden();
    initial.resolve();
    await initialFinished.promise;

    const listRequests = requests.list;
    state.lastProcessedAt = clusters[0].first_seen;
    await page.clock.fastForward(5_000);
    await expect.poll(() => requests.list).toBeGreaterThan(listRequests);
    expect(historyRequests).toBe(1);
    await open.click();
    await expect(detail.getByText("Chưa có dữ liệu xu hướng trong khoảng thời gian này.")).toBeVisible();
    expect(historyRequests).toBe(2);
  } finally {
    initial.resolve();
  }
});

test("does not reload history when the cluster list refresh fails", async ({ page }) => {
  await page.clock.install();
  const { historyRequests, state } = await mockDashboard(page, 2);
  const heartbeat = page.waitForResponse("**/api/clustering/health");
  await page.goto("/?view=radar");
  await heartbeat;
  await page.getByRole("button", { name: "Mở cụm Pattern 1", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
  await expect(detail.getByRole("img", { name: "Anomaly score history" })).toBeVisible();
  state.failList = true;
  state.lastProcessedAt = new Date().toISOString();
  await page.clock.fastForward(5_000);
  await expect(page.getByText("Test list failure", { exact: true })).toBeVisible();
  await expect(detail.getByRole("img", { name: "Anomaly score history" })).toBeVisible();
  expect([...historyRequests]).toEqual([["c1", 1]]);
});

test("keeps idle Heatmap and Radar free of history requests with 100 clusters", async ({ page }) => {
  await page.clock.install();
  const { requests, historyRequests, clusters } = await mockDashboard(page, 99);
  for (const cluster of clusters) cluster.signature = "Shared pattern";
  await page.goto("/?view=heatmap&mode=all");
  await expect(page.getByRole("table", { name: "Heatmap Service × Pattern" })).toBeVisible();
  const refresh = page.getByRole("button", { name: "Làm mới ngay" });
  await expect(refresh).toBeEnabled();
  const initial = requests.list;

  await page.clock.fastForward(30_000);
  await expect.poll(() => requests.list).toBeGreaterThan(initial);
  await expect(refresh).toBeEnabled();
  expect(requests.history).toBe(0);

  await page.getByRole("tab", { name: "Radar" }).click();
  await expect(page.getByRole("group", { name: "Radar phân bố cụm" })).toBeVisible();
  const heatmapRequests = requests.list;
  await page.clock.fastForward(30_000);
  await expect.poll(() => requests.list).toBeGreaterThan(heatmapRequests);
  await expect(refresh).toBeEnabled();
  expect(requests.history).toBe(0);

  await page.getByRole("button", { name: "Xem chấm Shared pattern · demo-mobile", exact: true }).press("Enter");
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
  await expect(detail.getByRole("img", { name: "Anomaly score history" })).toBeVisible();
  expect([...historyRequests]).toEqual([["c100", 1]]);
});

for (const view of ["card", "table"]) {
  test(`loads and refreshes only in-view ${view} sparklines`, async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1280, height: 800 });
    const { requests, historyRequests, state } = await mockDashboard(page, 99);
    const heartbeat = page.waitForResponse("**/api/clustering/health");
    await page.goto(`/?view=${view}${view === "card" ? "&mode=all" : ""}`);
    await heartbeat;

    const first = page.getByRole("button", { name: "Mở cụm Pattern 1", exact: true });
    const last = page.getByRole("button", { name: "Mở cụm Pattern 100", exact: true });
    await first.scrollIntoViewIfNeeded();
    await expect.poll(() => historyRequests.get("c1")).toBe(1);
    expect(historyRequests.has("c50")).toBe(false);
    expect(historyRequests.has("c100")).toBe(false);

    if (view === "table") {
      await page.getByRole("group", { name: "Trạng thái xử lý" }).getByRole("button", { name: "Tất cả" }).click();
      const scoreColumn = page.getByRole("columnheader", { name: "Score", exact: true });
      await scoreColumn.getByRole("button").click();
      await expect(scoreColumn).toHaveAttribute("aria-sort", "ascending");
      await expect(page.getByRole("row").nth(1)).toContainText("Pattern 100");
    }
    await last.evaluate((element) => element.scrollIntoView({ block: "center", inline: "nearest" }));
    await expect.poll(() => historyRequests.get("c100")).toBe(1);
    await expect(last).toBeInViewport();
    const listRequests = requests.list;
    state.lastProcessedAt = new Date().toISOString();
    await page.clock.fastForward(5_000);
    await expect.poll(() => requests.list, { message: "Heartbeat refreshes the list" }).toBeGreaterThan(listRequests);
    await expect(last).toBeInViewport();
    await expect.poll(() => historyRequests.get("c100")).toBe(2);
    expect(historyRequests.get("c1")).toBe(1);
    expect(historyRequests.has("c50")).toBe(false);

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await expect.poll(async () => (await page.locator("main header").boundingBox())?.y).toBe(0);
  });
}

test("distinguishes the zero baseline from recorded score history in Table", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  const { histories, clusters } = await mockDashboard(page, 4);
  for (const [cluster, signature, score, count, status] of [
    [clusters[0], "simulated validation failure", 60, 61, "alerted"],
    [clusters[1], "sample log at zero score", 0, 1, "normal"],
    [clusters[2], "simulated runtime failure", 57.93, 58, "alerted"],
    [clusters[3], "simulated connection failure", 12, 12, "anomalous"],
    [clusters[4], "simulated downstream timeout", 16.25, 45, "alerted"],
  ] as const) {
    Object.assign(cluster, { signature, score, logs_total: count, status });
  }
  for (const [id, score] of [["c1", 60], ["c2", 0]] as const) {
    histories.set(id, [{ cluster_id: id, score, status: score ? "alerted" : "normal", recorded_at: clusters[0].last_seen }]);
  }
  histories.set("c3", [2.9, 57.93].map((score, index) => ({
    cluster_id: "c3", score, status: index ? "alerted" : "anomalous",
    recorded_at: index ? clusters[2].last_seen : clusters[2].first_seen,
  })));
  histories.set("c5", [15.9, 16.25].map((score, index) => ({
    cluster_id: "c5", score, status: "alerted",
    recorded_at: index ? clusters[4].last_seen : clusters[4].first_seen,
  })));
  await page.goto("/?view=table");
  await turnOffAutoRefresh(page);
  await page.getByRole("group", { name: "Trạng thái xử lý" }).getByRole("button", { name: "Tất cả" }).click();
  const table = page.getByRole("table", { name: "Bảng cụm bất thường" });
  const trend = (index: number) => table.getByRole("row").filter({
    has: page.getByRole("button", { name: `Mở cụm ${clusters[index - 1].signature}`, exact: true }),
  }).locator(`[data-cluster-history-id="c${index}"]`);

  await expect(table.getByRole("row")).toHaveCount(6);
  await trend(1).scrollIntoViewIfNeeded();
  const positive = trend(1).getByRole("img", { name: /^1 lần đo: score 60\.00/ });
  await expect(positive).toBeVisible();
  await expect(positive.getByText("0", { exact: true })).toBeVisible();
  await expect(positive.locator("span[style*='height']")).toHaveCSS("height", "20px");
  const zero = trend(2).getByRole("img", { name: /^1 lần đo: score 0\.00/ });
  await expect(zero.locator("span[style*='height']")).toHaveCSS("height", "0px");
  await expect(trend(3).getByRole("img", { name: "Anomaly score history" })).toBeVisible();
  const current = trend(4).getByRole("img", { name: /^Score hiện tại 12\.00\. Chưa có điểm lịch sử/ });
  await expect(current).toBeVisible();
  await expect(current.getByText("0", { exact: true })).toBeVisible();
  await expect(current.locator("span[style*='height']")).toHaveCSS("height", "4px");

  await expect(page.locator("html")).toHaveClass(/dark/);
});

test("restores Table trends from cache after switching to any other view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { historyRequests } = await mockDashboard(page, 3);
  await page.goto("/?view=table");
  await turnOffAutoRefresh(page);
  const table = page.getByRole("table", { name: "Bảng cụm bất thường" });
  const trend = table.getByRole("row").filter({
    has: page.getByRole("button", { name: "Mở cụm Pattern 1", exact: true }),
  }).getByRole("img", { name: "Anomaly score history" });
  await table.scrollIntoViewIfNeeded();
  await expect(trend).toBeVisible();
  for (const view of ["Card", "Heatmap", "Radar"]) {
    const tab = page.getByRole("tab", { name: view, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await page.getByRole("tab", { name: "Table", exact: true }).click();
    await expect(trend).toBeVisible();
  }
  expect(historyRequests.get("c1")).toBe(1);
});

test("loads Table history when the trend column enters the horizontal viewport", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 });
  const { clusters, requests, historyRequests, state } = await mockDashboard(page, 29);
  const heartbeat = page.waitForResponse("**/api/clustering/health");
  await page.goto("/?view=table");
  await heartbeat;

  const table = page.getByRole("table", { name: "Bảng cụm bất thường" });
  const row = table.getByRole("row").filter({
    has: page.getByRole("button", { name: "Mở cụm Pattern 18", exact: true }),
  });
  const status = row.getByRole("cell").first();
  const trend = row.getByRole("cell").filter({ has: page.locator('[data-cluster-history-id="c18"]') });
  const chart = trend.getByRole("img", { name: "Anomaly score history" });
  await status.evaluate((element) => element.scrollIntoView({ block: "center", inline: "nearest" }));
  await expect(status).toBeInViewport();
  await expect(trend).not.toBeInViewport();

  clusters[17].status = "alerted";
  state.lastProcessedAt = clusters[17].first_seen;
  await page.clock.fastForward(5_000);
  await expect(status).toHaveText("Alerted");
  expect(requests.history).toBe(0);

  await trend.evaluate((element) => element.scrollIntoView({ block: "nearest", inline: "center" }));
  await expect(trend).toBeInViewport();
  await expect(chart).toBeVisible();
  expect(historyRequests.get("c18")).toBe(1);
  expect(historyRequests.has("c1")).toBe(false);
  expect(historyRequests.has("c30")).toBe(false);

  const scroller = page.locator('[data-slot="table-container"]').filter({ has: table });
  await scroller.evaluate((element) => { element.scrollLeft = 0; });
  await expect(trend).not.toBeInViewport();
  await expect(chart).toHaveCount(0);
  const requestsBeforeRefresh = requests.history;
  clusters[17].status = "anomalous";
  state.lastProcessedAt = clusters[17].last_seen;
  await page.clock.fastForward(5_000);
  await expect(status).toHaveText("Anomalous");
  expect(requests.history).toBe(requestsBeforeRefresh);

  await status.click();
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
  await expect(detail.getByText("c18", { exact: true })).toBeVisible();
  await expect(detail.getByRole("img", { name: "Anomaly score history" })).toBeVisible();
  expect(historyRequests.get("c18")).toBe(2);
  expect(requests.history).toBe(requestsBeforeRefresh + 1);
});

test("clears a preview and restores focus when refresh removes its cluster from the facet", async ({ page }) => {
  await page.clock.install();
  const { clusters, state } = await mockDashboard(page, 1);
  const heartbeat = page.waitForResponse("**/api/clustering/health");
  await page.goto("/?view=radar");
  await heartbeat;
  const statuses = page.getByRole("navigation", { name: "Lọc theo trạng thái" });
  await statuses.getByRole("button", { name: /^Anomalous/ }).click();
  const open = page.getByRole("button", { name: "Mở cụm Pattern 1", exact: true });
  await open.click();
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
  await expect(detail).toBeVisible();

  clusters[0].status = "alerted";
  state.lastProcessedAt = new Date().toISOString();
  await page.clock.fastForward(5_000);
  await expect(detail).toBeHidden();
  await expect(page.getByRole("tab", { name: "Radar" })).toBeFocused();
  await statuses.getByRole("button", { name: /^Tất cả/ }).click();
  await expect(open).toBeVisible();
  await expect(detail).toBeHidden();
});

test("shows separate loading, failure and empty states and retries only the selected history", async ({ page }) => {
  const { historyFailures, historyRequests } = await mockDashboard(page, 1);
  historyFailures.add("c1");
  const delayed = Promise.withResolvers<void>();
  await page.route("**/api/clusters/c1/history", async (route) => {
    await delayed.promise;
    await route.fallback();
  });
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
  const empty = detail.getByText("Chưa có dữ liệu xu hướng trong khoảng thời gian này.");
  try {
    await page.goto("/?view=radar");
    await turnOffAutoRefresh(page);
    await page.getByRole("button", { name: "Mở cụm Pattern 1", exact: true }).click();
    await expect(detail.getByRole("status")).toHaveText("Đang tải lịch sử…");
    await expect(empty).toBeHidden();
  } finally {
    delayed.resolve();
  }

  await expect(detail.getByRole("alert")).toHaveText("Không tải được lịch sử.");
  await expect(empty).toBeHidden();
  const failedRequests = historyRequests.get("c1")!;
  historyFailures.delete("c1");
  await detail.getByRole("button", { name: "Thử lại" }).click();
  await expect(empty).toBeVisible();
  await expect(detail.getByRole("alert")).toBeHidden();
  expect([...historyRequests]).toEqual([["c1", failedRequests + 1]]);
});

test("keeps the last chart visible if a background history refresh fails", async ({ page }) => {
  await page.clock.install();
  const { historyFailures, state } = await mockDashboard(page, 2);
  const heartbeat = page.waitForResponse("**/api/clustering/health");
  await page.goto("/?view=radar");
  await heartbeat;
  await page.getByRole("button", { name: "Mở cụm Pattern 1", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
  const chart = detail.getByRole("img", { name: "Anomaly score history" });
  await expect(chart).toBeVisible();

  historyFailures.add("c1");
  state.lastProcessedAt = new Date().toISOString();
  await page.clock.fastForward(5_000);
  await expect(detail.getByRole("alert")).toContainText("Không cập nhật được lịch sử.");
  await expect(chart).toBeVisible();
  historyFailures.delete("c1");
  await detail.getByRole("button", { name: "Thử lại" }).click();
  await expect(detail.getByRole("alert")).toBeHidden();
  await expect(chart).toBeVisible();
});

test("loads fresh history when the time range changes with a warm cache", async ({ page }) => {
  const now = new Date();
  await page.clock.setFixedTime(now);
  const { clusters, histories, historyRequests } = await mockDashboard(page, 1);
  const original = { cluster_id: "c1", score: 7, status: "anomalous" as const,
    recorded_at: new Date(now.getTime() - 3_600_000).toISOString() };
  histories.set("c1", [original]);
  await page.goto("/?view=radar");
  await turnOffAutoRefresh(page);
  const open = page.getByRole("button", { name: "Mở cụm Pattern 1", exact: true });
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
  await open.click();
  await expect(detail.getByRole("img", { name: "Anomaly score history" })).toBeVisible();
  await detail.getByRole("button", { name: "Đóng chi tiết cụm" }).click();

  histories.set("c1", [original, { ...original, recorded_at: clusters[0].last_seen }]);
  await page.getByRole("combobox", { name: "Khoảng thời gian" }).click();
  const shorterRange = new Date(now.getTime() - 15 * 60_000).toISOString();
  const freshList = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/clusters" && url.searchParams.get("since") === shorterRange;
  });
  await page.getByRole("option", { name: "15 phút qua", exact: true }).click();
  await freshList;
  await expect(page.getByRole("button", { name: "Làm mới ngay" })).toBeEnabled();
  await open.click();
  await expect(detail.getByRole("img", { name: "Anomaly score history" })).toBeVisible();
  expect([...historyRequests]).toEqual([["c1", 2]]);
});

test("ignores a late history response after switching to another cluster", async ({ page }) => {
  const { clusters } = await mockDashboard(page, 2);
  const delayed = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const sent = Promise.withResolvers<void>();
  await page.route("**/api/clusters/c1/history", async (route) => {
    started.resolve();
    await delayed.promise;
    await route.fulfill({ json: { cluster_id: "c1", points: [{ cluster_id: "c1", status: "anomalous",
      score: 42, recorded_at: clusters[0].last_seen }] } }).catch(() => {});
    sent.resolve();
  });
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
  const empty = detail.getByText("Chưa có dữ liệu xu hướng trong khoảng thời gian này.");
  try {
    await page.goto("/?view=radar");
    await turnOffAutoRefresh(page);
    await page.getByRole("button", { name: "Mở cụm Pattern 1", exact: true }).click();
    await started.promise;
    await detail.getByRole("button", { name: "Đóng chi tiết cụm" }).click();
    await page.getByRole("button", { name: "Mở cụm Pattern 2", exact: true }).click();
    await expect(empty).toBeVisible();
    delayed.resolve();
    await sent.promise;
    await expect(detail.getByText("c2", { exact: true })).toBeVisible();
    await expect(empty).toBeVisible();
    await expect(detail.getByRole("img", { name: "Anomaly score history" })).toBeHidden();
  } finally {
    delayed.resolve();
  }
});

test("keeps Heatmap rows reachable when an update removes the last page", async ({ page }) => {
  const { clusters, requests } = await mockDashboard(page, 12);
  for (const [index, cluster] of clusters.entries()) {
    cluster.service = `service-${String(index + 1).padStart(2, "0")}`;
    cluster.signature = "Shared pattern";
  }
  await page.goto("/?view=heatmap&mode=all");
  await turnOffAutoRefresh(page);
  const table = page.getByRole("table", { name: "Heatmap Service × Pattern" });
  const pagination = page.getByRole("navigation", { name: "Phân trang cụm" });
  await pagination.getByRole("button", { name: "Trang sau" }).click();
  await expect(table.getByRole("rowheader")).toHaveText(["service-13"]);

  clusters.pop();
  await page.getByRole("button", { name: "Làm mới ngay" }).click();
  await expect(table.getByRole("rowheader")).toHaveCount(12);
  await expect(table.getByRole("rowheader").first()).toHaveText("service-01");
  await expect(pagination).toBeHidden();
  expect(requests.history).toBe(0);
});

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
  await page.route(triagePath, (route) => route.fulfill({
    json: triageResponse(clusters as ClusterRecord[], new URL(route.request().url()).searchParams),
  }));
  await page.goto("/?view=table");
  await page.getByRole("group", { name: "Trạng thái xử lý" }).getByRole("button", { name: "Tất cả" }).click();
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

test("moves the current episode through triage and returns it when a new episode starts", async ({ page }) => {
  const { clusters, requests, incidents } = await mockDashboard(page, 2);
  const target = { ...clusters[0], status: "alerted" };
  Object.assign(clusters[0], target);
  const original: IncidentEpisode = {
    episode_id: "c1:1", status: "open", window_from: target.first_seen, window_to: target.last_seen,
  };
  incidents.set("c1", original);
  await page.route(/\/api\/clusters\/c1(?:\?.*)?$/, (route) => {
    if (route.request().method() !== "PATCH") {
      return route.fulfill({ json: { ...target, incident: incidents.get("c1"), logs: [], logs_total: 0 } });
    }
    const action = route.request().postDataJSON() as IncidentAction;
    const incident: IncidentEpisode = action.action === "acknowledge"
      ? { ...original, status: "acknowledged" }
      : { ...original, status: "resolved", resolved_at: target.last_seen, disposition: action.disposition, note: action.note };
    incidents.set("c1", incident);
    return route.fulfill({ json: incident });
  });
  await page.route(/\/api\/assistant\/clusters\/c1\/conversation(?:\?.*)?$/, (route) => route.fulfill({ json: {
    cluster_id: "c1", episode_id: new URL(route.request().url()).searchParams.get("episode_id") ?? undefined, messages: [],
  } }));
  await page.goto("/?view=table");
  await turnOffAutoRefresh(page);
  const table = page.getByRole("table", { name: "Bảng cụm bất thường" });
  const row = table.getByRole("row").filter({ has: page.getByRole("button", { name: "Mở cụm Pattern 1", exact: true }) });
  const modes = page.getByRole("group", { name: "Trạng thái xử lý" });
  await expect(modes.getByRole("button", { name: "Cần xử lý" })).toHaveAttribute("aria-pressed", "true");
  await expect(row).toContainText("Chưa phân công");
  const before = requests.triage;
  await row.getByRole("button").click();
  await page.getByRole("link", { name: "Xem chi tiết đầy đủ" }).click();
  await page.getByRole("button", { name: "Tiếp nhận", exact: true }).click();
  await expect(page.getByRole("status", { name: "Trạng thái xử lý" })).toHaveText("Đã tiếp nhận");
  await page.getByRole("button", { name: "Đóng sự cố", exact: true }).click();
  const close = page.getByRole("dialog", { name: "Đóng sự cố" });
  await close.getByLabel("Kết luận").selectOption("confirmed_incident");
  await close.getByLabel("Nguyên nhân gốc hoặc lý do báo động giả").fill("Đã xác minh.");
  await close.getByRole("button", { name: "Lưu kết luận" }).click();
  await expect(close).toBeHidden();
  await page.getByRole("link", { name: "Về danh sách cụm" }).click();
  await expect(table).toBeVisible();
  expect(requests.triage).toBeGreaterThan(before);
  await expect(row).toHaveCount(0);
  await modes.getByRole("button", { name: "Đã đóng" }).click();
  await expect(row.getByRole("cell", { name: "Alerted", exact: true })).toBeVisible();
  const badge = row.getByText("Đã đóng", { exact: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const scroller = page.locator('[data-slot="table-container"]').filter({ has: table });
  const width = await scroller.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(width).toBeGreaterThan(0);
  await badge.scrollIntoViewIfNeeded();
  await expect(badge).toBeInViewport();
  const colors: string[] = [];
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
    colors.push(await badge.evaluate((el) => getComputedStyle(el).color));
  }
  expect(colors[0]).not.toBe(colors[1]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  incidents.set("c1", { ...original, episode_id: "c1:2" });
  await page.getByRole("button", { name: "Làm mới ngay" }).click();
  await expect(page.getByText("Không có sự cố đã đóng khớp bộ lọc.")).toBeVisible();
  await modes.getByRole("button", { name: "Cần xử lý" }).click();
  await expect(row).toContainText("Chưa phân công");
});

test("paginates triage, applies the service filter and keeps detection available during an incident outage", async ({ page }) => {
  const { state } = await mockDashboard(page, 29);
  await page.goto("/?view=table");
  const table = page.getByRole("table", { name: "Bảng cụm bất thường" });
  await expect(table.getByRole("row")).toHaveCount(26);
  await page.getByRole("button", { name: "Trang sau" }).click();
  await expect(table.getByRole("row")).toHaveCount(5);
  await expect(page.getByText("Trang 2 / 2")).toBeVisible();
  const modes = page.getByRole("group", { name: "Trạng thái xử lý" });
  state.failTriage = true;
  await modes.getByRole("button", { name: "Đã đóng" }).click();
  await expect(page.getByRole("alert")).toContainText("Danh sách xử lý chưa khả dụng.");
  await modes.getByRole("button", { name: "Tất cả" }).click();
  await expect(page.getByText("Trạng thái xử lý chưa khả dụng.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^demo-mobile/ }).click();
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table.getByRole("cell", { name: "Normal", exact: true })).toBeVisible();
  await expect(table.getByRole("cell", { name: "Chưa khả dụng", exact: true })).toBeVisible();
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
  await page.route(triagePath, (route) => route.fulfill({
    json: triageResponse(clusters as ClusterRecord[], new URL(route.request().url()).searchParams),
  }));
  await page.goto("/?view=heatmap&mode=all");

  const heatmap = page.getByRole("table", { name: "Heatmap Service × Pattern" });
  await expect(heatmap.getByRole("rowheader")).toHaveText(["demo-mobile", "demo-web"]);
  await expect(heatmap.getByRole("columnheader")).toHaveText(["Service / Pattern", "Runtime", "Timeout"]);
  const legend = page.getByRole("list", { name: "Chú giải màu Heatmap" });
  for (const status of ["Normal", "Anomalous", "Alerted", "Không có cụm"]) {
    await expect(legend.getByText(status, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole("status").filter({ hasText: "1 cụm thiếu" })).toBeVisible();

  const winner = heatmap.getByRole("button", { name: "Mở cụm Timeout · demo-web · Anomalous · Số log 12", exact: true });
  await expect(winner.getByText("12", { exact: true })).toBeVisible();
  await expect(winner.getByText("Anomalous", { exact: true })).toBeVisible();
  await expect(winner).toHaveClass(/bg-amber-100/);
  const alert = heatmap.getByRole("button", { name: "Mở cụm Runtime · demo-mobile · Alerted · Số log 7", exact: true });
  await expect(alert.getByText("Alerted", { exact: true })).toBeVisible();
  await expect(alert).toHaveClass(/bg-red-100/);
  const normal = heatmap.getByRole("button", { name: "Mở cụm Timeout · demo-mobile · Normal · Số log 0", exact: true });
  await expect(normal.getByText("Normal", { exact: true })).toBeVisible();
  await expect(normal.getByText("0", { exact: true })).toBeVisible();
  await expect(heatmap.getByLabel("Không có cụm")).toHaveText("—");

  await winner.hover();
  const tooltip = page.getByRole("tooltip").filter({ hasText: "Phát hiện Anomalous" });
  await expect(tooltip).toContainText("Timeout");
  await expect(tooltip).toContainText("Phát hiện Anomalous");
  await expect(tooltip).toContainText("Score 8.50");
  await expect(tooltip).toContainText("Số log 12");
  await expect(tooltip).toContainText("Gần nhất");
  await winner.press("Enter");
  await expect(page.getByRole("dialog", { name: "Chi tiết cụm" }).getByText("winner", { exact: true })).toBeVisible();

  await page.keyboard.press("Escape");
  await heatmap.getByRole("button", { name: "+1 cụm" }).click();
  await page.getByRole("menuitem", { name: /lower/ }).click();
  await expect(page.getByRole("dialog").getByText("lower", { exact: true })).toBeVisible();

  clusters = clusters.filter((cluster) => cluster.cluster_id === "legacy");
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "Không đủ dữ liệu để dựng Heatmap" })).toBeVisible();
  await expect(heatmap).toHaveCount(0);
});
