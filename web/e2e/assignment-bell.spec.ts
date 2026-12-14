import { expect, test, type Page } from "@playwright/test";
import type { AssignmentNotification } from "../src/lib/api";

function assignment(index: number): AssignmentNotification {
  const clusterId = "cluster-" + index;
  return {
    cluster_id: clusterId, episode_id: clusterId + ":2", episode: 2, revision: 1,
    assigned_at: new Date(Date.now() - index * 90_000).toISOString(),
    assigned_by: index % 2 ? "linh" : "nam", service: index % 2 ? "demo-web" : "demo-mobile",
    signature: ["simulated runtime failure", "simulated downstream timeout", "simulated connection failure"][index % 3],
  };
}

async function setup(page: Page, count = 1) {
  const state = {
    items: Array.from({ length: count }, (_, i) => assignment(i)),
    requests: 0, writes: 0, dashboardReads: 0, unavailable: false, signedIn: true, newerEpisode: false,
  };
  await page.addInitScript(() => localStorage.setItem("lae-dashboard-auto-refresh", "off"));
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const { pathname, searchParams } = new URL(req.url());
    const reply = (json: unknown, status = 200) => route.fulfill({ json, status });
    if (pathname === "/api/auth/refresh") {
      return state.signedIn ? reply({
        token: "assignment-test", session_id: "bell", expires_at: new Date(Date.now() + 3600_000).toISOString(),
      }) : reply({}, 401);
    }
    if (pathname.endsWith("/triage/notifications")) {
      expect(req.headers().authorization).toBe("Bearer assignment-test");
      expect(req.method()).toBe("GET");
      state.requests++;
      const from = Number(searchParams.get("offset"));
      const limit = Number(searchParams.get("limit"));
      return state.unavailable ? reply({}, 503) : reply({
        total: state.items.length, items: state.items.slice(from, from + limit),
      });
    }
    if (pathname.endsWith("/assignees")) return reply({ viewer: "manhpd", usernames: ["manhpd", "linh", "nam"] });
    const first = assignment(0);
    const incident = { ...first, assigned_to: "manhpd", status: "open", window_from: first.assigned_at,
      window_to: new Date(Date.now() + 1000).toISOString() };
    const cluster = { ...first, first_seen: first.assigned_at, last_seen: first.assigned_at,
      status: "alerted", score: 12, trace_ids: [], logs_total: 12, logs: [] };
    if (pathname === "/api/clusters" || pathname === "/api/clusters/triage") {
      state.dashboardReads++;
      return reply({
        total: 1, clusters: [{ ...cluster, handling: incident }], detection_counts: { alerted: 1 },
        service_counts: { "demo-mobile": 1 }, incident_available: true,
      });
    }
    if (pathname === "/api/clusters/cluster-0") {
      if (req.method() === "PATCH") {
        state.writes++;
        expect(req.postDataJSON()).toEqual({ action: "acknowledge", episode_id: "cluster-0:2", expected_revision: 1 });
        state.items = [];
        return reply({ ...incident, status: "acknowledged", acknowledged_by: "manhpd", revision: 2 });
      }
      return reply({ ...cluster, incident: state.newerEpisode ? { ...incident, episode: 3, episode_id: "cluster-0:3" } : incident });
    }
    if (pathname.endsWith("/episodes")) return reply({ current: incident, history: [
      { ...incident, status: "resolved", episode_id: "cluster-0:1", episode: 1, resolved_at: first.assigned_at },
    ], next_before: null });
    if (pathname.endsWith("/history")) return reply({ points: [] });
    if (pathname.endsWith("/conversation")) return reply({ cluster_id: "cluster-0", episode_id: searchParams.get("episode_id"), messages: [] });
    if (pathname.endsWith("/search")) return reply({ total: 0, results: [] });
    if (pathname.endsWith("/aggregations")) return reply({ histogram: [], levels: [], services: [] });
    return reply({ status: "ok" });
  });
  return state;
}

const bell = (page: Page) => page.getByRole("button", { name: "Thông báo công việc" });
const inbox = (page: Page) => page.getByRole("dialog", { name: "Việc chờ tôi nhận" });

test("polls while dashboard refresh is off, follows assignment and clears only after acceptance", async ({ page }) => {
  await page.clock.install();
  const state = await setup(page, 0);
  await page.goto("/?view=table");
  await expect(bell(page)).toHaveAccessibleDescription("0 việc chờ bạn tiếp nhận");
  await expect(page.getByRole("table")).toBeVisible();
  const reads = state.dashboardReads;
  const before = state.requests;
  state.items = [assignment(0)];
  await page.clock.fastForward(15_100);
  await expect(bell(page)).toHaveText("1");
  expect(state.requests).toBe(before + 1);
  expect(state.dashboardReads).toBe(reads);
  await expect(page.getByText("Bạn có việc mới chờ tiếp nhận")).toBeVisible();
  await bell(page).press("Enter");
  await expect(inbox(page)).toContainText("Đợt #2 · Giao bởi nam");
  await page.keyboard.press("Escape");
  await expect(bell(page)).toBeFocused();
  await expect(bell(page)).toHaveText("1");
  expect(state.writes).toBe(0);
  await bell(page).click();
  await inbox(page).getByRole("link", { name: /demo-mobile/ }).click();
  await expect(page).toHaveURL("/clusters/cluster-0");
  await expect(bell(page)).toHaveText("1");
  await page.getByRole("button", { name: "Tiếp nhận", exact: true }).click();
  await expect(bell(page)).toHaveAccessibleDescription("0 việc chờ bạn tiếp nhận");
  expect(state.writes).toBe(1);
});

test("follows the signed-in admin across pages and links to the personal queue", async ({ page }) => {
  await setup(page, 3);
  await page.goto("/search");
  await expect(bell(page)).toHaveText("3");
  await page.getByRole("link", { name: "Trạng thái hệ thống" }).click();
  await expect(page).toHaveURL("/system-status");
  await expect(bell(page)).toHaveText("3");
  await bell(page).click();
  await inbox(page).getByRole("link", { name: /Xem trên Dashboard/ }).click();
  await expect(page.getByLabel("Lọc công việc")).toHaveValue("pending_mine");
  await expect(page.getByRole("tab", { name: "Table" })).toHaveAttribute("aria-selected", "true");
  await expect(bell(page)).toHaveText("3");
});

test("hides private work on public pages without a session", async ({ page }) => {
  const state = await setup(page);
  state.signedIn = false;
  await page.goto("/system-status");
  await expect(page.getByRole("link", { name: "Đăng nhập" })).toBeVisible();
  await expect(bell(page)).toHaveCount(0);
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Đăng nhập quản trị" })).toBeVisible();
  await expect(bell(page)).toHaveCount(0);
  expect(state.requests).toBe(0);
});

test("mobile inbox paginates, recovers from an outage and removes handed-off work", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ colorScheme: "dark" });
  const state = await setup(page, 9);
  state.unavailable = true;
  await page.goto("/search");
  await expect(bell(page)).toHaveText("!");
  await bell(page).click();
  await expect(inbox(page).getByRole("alert")).toContainText("Chưa tải được thông báo");
  state.unavailable = false;
  await inbox(page).getByRole("button", { name: "Thử lại" }).click();
  await expect(inbox(page).getByRole("listitem")).toHaveCount(8);
  await expect(inbox(page)).toBeInViewport({ ratio: 1 });
  await inbox(page).getByRole("button", { name: "Thông báo trang sau" }).click();
  await expect(inbox(page).getByRole("listitem")).toHaveCount(1);
  await expect(inbox(page).getByRole("listitem").getByRole("link")).toHaveAttribute("href", "/clusters/cluster-8");
  state.items = [];
  await inbox(page).getByRole("button", { name: "Làm mới thông báo" }).click();
  await expect(inbox(page)).toContainText("Không có việc chờ bạn tiếp nhận");
  await expect(bell(page)).toHaveAccessibleDescription("0 việc chờ bạn tiếp nhận");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("same-cluster notification exits archived evidence and reports a superseded episode", async ({ page }) => {
  const state = await setup(page);
  await page.goto("/clusters/cluster-0");
  await page.getByText("Lịch sử các đợt", { exact: true }).click();
  await page.getByRole("button", { name: /Đợt #1/ }).click();
  await expect(page.getByText("Đợt trước · Chỉ đọc", { exact: true })).toBeVisible();
  state.newerEpisode = true;
  await bell(page).click();
  await inbox(page).getByRole("listitem").getByRole("link").click();
  await expect(page.getByText("Đợt trước · Chỉ đọc", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Đợt được thông báo đã kết thúc/)).toBeVisible();
  expect(state.writes).toBe(0);
});
