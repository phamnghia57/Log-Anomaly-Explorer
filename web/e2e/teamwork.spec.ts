import { expect, test, type Page } from "@playwright/test";
import type { IncidentEpisode } from "../src/lib/api";

async function teamDashboard(page: Page) {
  const time = new Date(Date.now() - 60_000).toISOString();
  const episode: IncidentEpisode = { episode_id: "runtime:1", revision: 0, status: "open", window_from: time, window_to: time };
  const rows = [
    { id: "runtime", signature: "simulated runtime failure", handling: episode },
    { id: "timeout", signature: "simulated downstream timeout", handling: {
      ...episode, episode_id: "timeout:1", revision: 1, assigned_to: "linh", assigned_by: "manhpd", assigned_at: time,
    } },
    { id: "connection", signature: "simulated connection failure", handling: {
      ...episode, episode_id: "connection:1", revision: 1, status: "acknowledged", assigned_to: "manhpd", acknowledged_at: time,
    } },
    { id: "downstream", signature: "simulated downstream failure", handling: {
      ...episode, episode_id: "downstream:1", revision: 2, status: "resolved", assigned_to: "linh", resolved_by: "manhpd", resolved_at: time,
    } },
  ].map(({ id, signature, handling }, index) => ({
    cluster_id: id, signature, handling, status: index === 1 ? "anomalous" : "alerted", score: 10 - index,
    service: index % 2 ? "demo-mobile" : "demo-web", logs_total: 12 + index, trace_ids: [],
    first_seen: time, last_seen: time,
  }));
  const requests: URLSearchParams[] = [];
  await page.route("**/api/**", (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const send = (json: unknown) => route.fulfill({ json });
    if (pathname === "/api/auth/refresh") return send({
      token: "team", session_id: "team", expires_at: new Date(Date.now() + 3600000).toISOString(),
    });
    if (pathname === "/api/clusters") return send({ total: 4, clusters: rows });
    if (pathname.endsWith("/assignees")) return send({ viewer: "manhpd", usernames: ["linh", "manhpd", "nam"] });
    if (pathname.endsWith("/triage")) {
      requests.push(searchParams);
      const mode = searchParams.get("mode");
      const assignee = searchParams.get("assignee");
      const mine = searchParams.get("work") === "mine";
      const clusters = rows.filter(({ handling }) =>
        (mode === "all" || (mode === "resolved") === (handling.status === "resolved")) &&
        (!assignee || handling.assigned_to === assignee) && (!mine || handling.assigned_to === "manhpd"));
      return send({
        total: clusters.length, clusters, incident_available: true,
        detection_counts: { alerted: clusters.length }, service_counts: {},
        mode_counts: { all: 4, needs_attention: 3, resolved: 1 },
        work_counts: { all: 3, unassigned: 1, pending: 1, in_progress: 1, mine: 1, pending_mine: 0 },
      });
    }
    if (pathname.endsWith("/history")) return send({ points: [1, 4, 2, 7].map((score, i) => ({
      score, recorded_at: new Date(Date.now() - (5 - i) * 60000).toISOString(), status: "alerted",
    })) });
    return send({});
  });
  return { rows, requests };
}

test("shares the active queue, assignees, closed episodes and URL across all views", async ({ page }) => {
  const { requests } = await teamDashboard(page);
  await page.goto("/?view=table&keep=yes");
  const table = page.getByRole("table", { name: "Bảng cụm bất thường" });
  await expect(table).toContainText("Chưa phân công");
  await expect(table).toContainText("Chờ tiếp nhận");
  await expect(table).toContainText("Đang xử lý");
  expect(requests.at(-1)?.get("limit")).toBe("100");
  const filters = page.getByRole("group", { name: "Trạng thái xử lý" });
  await page.getByLabel("Người phụ trách").selectOption("linh");
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table).toContainText("linh");
  await page.getByLabel("Người phụ trách").selectOption("");
  await page.getByLabel("Lọc công việc").selectOption("mine");
  await expect(table).toContainText("manhpd");
  await page.reload();
  await expect(page.getByLabel("Lọc công việc")).toHaveValue("mine");
  await filters.getByRole("button", { name: "Đã đóng" }).click();
  await expect(table).toContainText("Đóng bởi manhpd");
  const reads = requests.length;
  for (const name of ["Card", "Heatmap", "Radar", "Table"]) {
    await page.getByRole("tab", { name, exact: true }).click();
    const panel = page.getByRole("tabpanel", { name });
    await expect(panel.getByRole("button", { name: /^Mở cụm/ })).toHaveCount(1);
    await panel.getByRole("button", { name: /^Mở cụm/ }).click();
    const sheet = page.getByRole("dialog", { name: "Chi tiết cụm" });
    await expect(sheet).toContainText("Đã đóng");
    await expect(sheet).toContainText("linh");
    await expect(sheet).toContainText("Đóng bởi manhpd");
    await expect(sheet.getByRole("button", { name: "Chuyển việc" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  }
  expect(requests).toHaveLength(reads);
  await expect(page).toHaveURL(/keep=yes&mode=resolved/);
});
