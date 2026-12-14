import { expect, test, type Page } from "@playwright/test";
import type { IncidentAction, IncidentEpisode } from "../src/lib/api";

const clusterId = "incident-status";
const windowFrom = "2026-12-05T10:00:00Z";
const windowTo = "2026-12-05T10:01:00Z";

async function mockIncidentStatus(page: Page, incident: IncidentEpisode | null) {
  const actions: IncidentAction[] = [];
  await page.route("**/api/**", (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === "/api/auth/refresh") {
      return route.fulfill({ json: {
        token: "status-test",
        session_id: "status-session",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      } });
    }
    if (pathname.endsWith("/conversation")) {
      return route.fulfill({ json: { cluster_id: clusterId, episode_id: searchParams.get("episode_id") ?? undefined, messages: [] } });
    }
    if (pathname.endsWith("/history")) {
      return route.fulfill({ json: { cluster_id: clusterId, points: [] } });
    }
    if (pathname === `/api/clusters/${clusterId}`) {
      if (route.request().method() === "PATCH") {
        const action = route.request().postDataJSON() as IncidentAction;
        if (action.action !== "acknowledge" && action.action !== "resolve") throw Error("Unexpected action");
        actions.push(action);
        if (actions.length === 1) {
          return route.fulfill({ status: 503, json: { detail: "Incident unavailable" } });
        }
        return route.fulfill({ json: action.action === "acknowledge"
          ? { ...incident, status: "acknowledged", acknowledged_by: "demo-operator", acknowledged_at: windowTo }
          : { ...incident, status: "resolved", acknowledged_by: "demo-operator", acknowledged_at: windowTo,
            resolved_by: "demo-operator", resolved_at: windowTo, disposition: action.disposition, note: action.note },
        });
      }
      return route.fulfill({ json: {
        cluster_id: clusterId, signature: "Simulated runtime failure", service: "demo-web",
        status: "alerted", score: 9, first_seen: windowFrom, last_seen: windowTo,
        log_ids: [], trace_ids: [], logs: [], logs_total: 0, incident,
      } });
    }
    return route.fulfill({ json: {} });
  });
  return actions;
}

test("shows independent detection and handling statuses through an incident lifecycle", async ({ page }) => {
  const episodeId = `${clusterId}:1`;
  const actions = await mockIncidentStatus(page, {
    episode_id: episodeId, status: "open", window_from: windowFrom, window_to: windowTo,
  });
  await page.goto(`/clusters/${clusterId}`);
  const status = page.getByRole("status", { name: "Trạng thái xử lý" });
  const detection = page.getByText("Alerted", { exact: true });
  const controls = page.getByRole("region", { name: "Xử lý sự cố" });
  const acknowledge = controls.getByRole("button", { name: "Tiếp nhận", exact: true });
  const close = controls.getByRole("button", { name: "Đóng sự cố", exact: true });

  await expect(detection).toBeVisible();
  await expect(status).toHaveText("Chưa phân công");
  await acknowledge.click();
  await expect(controls.getByRole("alert")).toHaveText("Không lưu được trạng thái. Vui lòng thử lại.");
  await expect(status).toHaveText("Chưa phân công");

  await acknowledge.click();
  await expect(status).toHaveText("Đang xử lý");
  await expect(controls.getByText(/demo-operator tiếp nhận lúc/)).toBeVisible();
  await expect(acknowledge).toBeHidden();
  await close.click();
  const dialog = page.getByRole("dialog", { name: "Đóng sự cố" });
  await dialog.getByLabel("Kết luận").selectOption("confirmed_incident");
  await dialog.getByLabel("Nguyên nhân gốc hoặc lý do báo động giả").fill("Đã xác minh lỗi mô phỏng.");
  await dialog.getByRole("button", { name: "Lưu kết luận" }).click();

  await expect(dialog).toBeHidden();
  await expect(status).toHaveText("Đã đóng");
  await expect(detection).toBeVisible();
  await expect(close).toBeHidden();
  await expect(controls.getByText(/demo-operator đóng lúc/)).toBeVisible();
  await expect(controls.getByText("Sự cố thật", { exact: true })).toBeVisible();
  await expect(controls.getByText("Đã xác minh lỗi mô phỏng.", { exact: true })).toBeVisible();
  expect(actions.map(({ action, episode_id }) => [action, episode_id])).toEqual([
    ["acknowledge", episodeId], ["acknowledge", episodeId], ["resolve", episodeId],
  ]);
});

test("shows unavailability alongside detection on mobile in both themes", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await mockIncidentStatus(page, null);
  await page.goto(`/clusters/${clusterId}`);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${colorScheme}\\b`));
    await expect(page.getByText("Phát hiện", { exact: true })).toBeVisible();
    await expect(page.getByText("Alerted", { exact: true })).toBeVisible();
    await expect(page.getByText("Xử lý", { exact: true })).toBeVisible();
    await expect(page.getByRole("status", { name: "Trạng thái xử lý" })).toHaveText("Chưa khả dụng");
    await expect(page.getByRole("button", { name: "Tiếp nhận", exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "Đóng sự cố", exact: true })).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
});
