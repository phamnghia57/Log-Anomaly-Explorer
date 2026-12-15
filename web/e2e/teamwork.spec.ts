import { expect, test, type Page } from "@playwright/test";
import type { IncidentEpisode } from "../src/lib/api";

async function teamDashboard(page: Page) {
  const time = new Date(Date.now() - 60_000).toISOString();
  const episode: IncidentEpisode = { episode_id: "runtime:1", revision: 0, status: "open", window_from: time, window_to: time };
  const rows: { id: string; signature: string; handling: IncidentEpisode }[] = [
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
  ];
  const records = rows.map(({ id, signature, handling }, index) => ({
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
    if (pathname === "/api/clusters") return send({ total: 4, clusters: records });
    if (pathname.endsWith("/assignees")) return send({ viewer: "manhpd", usernames: ["linh", "manhpd", "nam"] });
    if (pathname.endsWith("/triage")) {
      requests.push(searchParams);
      const mode = searchParams.get("mode");
      const assignee = searchParams.get("assignee");
      const mine = searchParams.get("work") === "mine";
      const clusters = records.filter(({ handling }) =>
        (mode === "all" || (mode === "resolved") === (handling.status === "resolved")) &&
        (!assignee || handling.assigned_to === assignee) && (!mine || handling.assigned_to === "manhpd"));
      const detection_counts: Record<string, number> = {};
      const service_counts: Record<string, number> = {};
      for (const cluster of clusters) {
        detection_counts[cluster.status] = (detection_counts[cluster.status] ?? 0) + 1;
        service_counts[cluster.service] = (service_counts[cluster.service] ?? 0) + 1;
      }
      return send({
        total: clusters.length, clusters, incident_available: true,
        detection_counts, service_counts,
        mode_counts: { all: 4, needs_attention: 3, resolved: 1 },
        work_counts: { all: 3, unassigned: 1, pending: 1, in_progress: 1, mine: 1, pending_mine: 0 },
      });
    }
    if (pathname.endsWith("/history")) return send({ points: [1, 4, 2, 7].map((score, i) => ({
      score, recorded_at: new Date(Date.now() - (5 - i) * 60000).toISOString(), status: "alerted",
    })) });
    return send({});
  });
  return { rows: records, requests };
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

test("hands off work in the preview, releases it in Incident View and checks stale writes", async ({ page }) => {
  const { rows } = await teamDashboard(page);
  const row = rows[0];
  const updates: unknown[] = [];
  const at = row.first_seen;
  await page.route(/\/api\/clusters\/runtime(?:\?.*)?$/, (route) => {
    if (route.request().method() !== "PATCH") {
      return route.fulfill({ json: { ...row, incident: row.handling, logs: [] } });
    }
    const data = route.request().postDataJSON();
    updates.push(data);
    const old = row.handling;
    const target = data.action === "acknowledge" ? "manhpd" : data.assigned_to ?? null;
    row.handling = {
      ...old, revision: (old.revision ?? 0) + 1, assigned_to: target, assigned_at: at, assigned_by: "manhpd",
      status: data.action === "acknowledge" ? "acknowledged" : "open",
      assignment_history: [...(old.assignment_history ?? []), {
        action: data.action, actor: "manhpd", from_user: old.assigned_to ?? null, to_user: target, at, reason: data.reason,
      }],
    };
    return route.fulfill({ json: row.handling });
  });
  await page.goto("/?view=card&mode=needs_attention");
  await page.getByRole("button", { name: "Mở cụm simulated runtime failure" }).click();
  const preview = page.getByRole("dialog", { name: "Chi tiết cụm" });
  await preview.getByRole("button", { name: "Giao việc" }).click();
  const assign = page.getByRole("dialog", { name: "Giao việc" });
  await expect(assign.getByRole("option", { name: "manhpd" })).toHaveCount(0);
  await assign.getByLabel("Giao cho").selectOption("linh");
  await assign.getByRole("button", { name: "Xác nhận" }).click();
  await expect(preview).toContainText("Chờ tiếp nhận");
  await expect(preview.getByRole("button", { name: "Tiếp nhận" })).toHaveCount(0);
  await preview.getByRole("button", { name: "Chuyển việc" }).click();
  const transfer = page.getByRole("dialog", { name: "Chuyển việc" });
  await transfer.getByLabel("Giao cho").selectOption("nam");
  await expect(transfer.getByRole("button", { name: "Xác nhận" })).toBeDisabled();
  await transfer.getByLabel("Lý do chuyển việc").fill("Đổi ca");
  await transfer.getByRole("button", { name: "Xác nhận" }).click();
  await expect(preview).toContainText("nam");
  await preview.getByRole("link", { name: "Xem chi tiết đầy đủ" }).click();
  const controls = page.getByRole("region", { name: "Xử lý sự cố" });
  await expect(controls).toContainText("manhpd chuyển việc từ linh sang nam");
  await expect(controls).toContainText("Đổi ca");
  await expect(controls.getByRole("button", { name: "Tiếp nhận" })).toHaveCount(0);
  await expect(controls.getByRole("button", { name: "Đóng sự cố" })).toBeEnabled();
  await controls.getByRole("button", { name: "Trả việc" }).click();
  const release = page.getByRole("dialog", { name: "Trả việc" });
  await release.getByLabel("Lý do trả việc").fill("Hết ca");
  await release.getByRole("button", { name: "Xác nhận" }).click();
  await controls.getByRole("button", { name: "Tiếp nhận" }).click();
  await expect(controls).toContainText("manhpd tiếp nhận lúc");
  expect(updates).toEqual([
    { action: "assign", assigned_to: "linh", episode_id: "runtime:1", expected_revision: 0 },
    { action: "reassign", assigned_to: "nam", episode_id: "runtime:1", expected_revision: 1, reason: "Đổi ca" },
    { action: "unassign", episode_id: "runtime:1", expected_revision: 2, reason: "Hết ca" },
    { action: "acknowledge", episode_id: "runtime:1", expected_revision: 3 },
  ]);

  await page.route("**/api/clusters/runtime", (route) => {
    row.handling = { ...row.handling, assigned_to: "linh", status: "open", revision: 5 };
    return route.fulfill({ status: 409, json: { detail: "Conflict" } });
  });
  await controls.getByRole("button", { name: "Trả việc" }).click();
  await release.getByLabel("Lý do trả việc").fill("Chuyển ca lần hai");
  await release.getByRole("button", { name: "Xác nhận" }).click();
  await expect(release.getByRole("alert")).toContainText("Sự cố đã thay đổi");
  await expect(release.getByRole("button", { name: "Xác nhận" })).toBeDisabled();
  await release.getByRole("button", { name: "Hủy" }).click();
  await expect(controls).toContainText("Phụ trách linh");
  await page.getByRole("link", { name: "Về danh sách cụm" }).click();
  await expect(page).toHaveURL("/?view=card&mode=needs_attention");
});

test("only the assigned admin sees the accept action for pending work", async ({ page }) => {
  const { rows } = await teamDashboard(page);
  rows[1].handling.assigned_to = "manhpd";
  await page.goto("/?view=table");
  await page.getByRole("button", { name: "Mở cụm simulated downstream timeout" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Tiếp nhận" })).toBeEnabled();
});
