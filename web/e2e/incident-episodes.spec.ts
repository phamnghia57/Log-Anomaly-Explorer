import { expect, test } from "@playwright/test";
import type { IncidentEpisode } from "../src/lib/api";

const clusterId = "recurring";
const first = {
  episode_id: "recurring:1", episode: 1, status: "resolved",
  window_from: "2026-12-01T10:00:00Z", window_to: "2026-12-01T10:01:00Z",
  acknowledged_at: "2026-12-01T10:02:00Z", acknowledged_by: "first-operator",
  resolved_at: "2026-12-01T10:04:00Z", resolved_by: "first-resolver",
  disposition: "confirmed_incident", note: "Original failure",
} satisfies IncidentEpisode;
const other = {
  ...first, episode_id: "recurring:2", episode: 2, note: "Different failure",
} satisfies IncidentEpisode;
const current = {
  episode_id: "recurring:3", episode: 3, status: "open",
  window_from: "2026-12-02T09:00:00Z", window_to: "2026-12-02T09:03:00Z",
  detected_at: "2026-12-02T09:00:00Z",
} satisfies IncidentEpisode;

test("switches between the current and closed episodes without mixing actions or evidence", async ({ page }) => {
  const evidenceRequests: string[] = [];
  let searchParams: URLSearchParams | undefined;
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    switch (url.pathname) {
      case "/api/auth/refresh":
        return route.fulfill({ json: {
          token: "episode-test", session_id: "episode-session", expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
        } });
      case `/api/clusters/${clusterId}`:
        return route.fulfill({ json: {
          cluster_id: clusterId, status: "alerted", service: "billing", signature: "Simulated timeout", score: 4,
          first_seen: current.window_from, last_seen: current.window_to, logs: [], logs_total: 0, trace_ids: [], incident: current,
        } });
      case `/api/clusters/${clusterId}/history`:
        return route.fulfill({ json: { points: [] } });
      case `/api/assistant/clusters/${clusterId}/conversation`:
        return route.fulfill({ json: { cluster_id: clusterId, episode_id: url.searchParams.get("episode_id") ?? undefined, messages: [] } });
      case `/api/clusters/${clusterId}/episodes`:
        return route.fulfill({ json: url.searchParams.get("before") === "2"
          ? { current, history: [first], next_before: null } : { current, history: [other], next_before: 2 } });
      case "/api/search":
        searchParams = url.searchParams;
        return route.fulfill({ json: { total: 0, results: [] } });
      case "/api/search/aggregations":
        return route.fulfill({ json: { histogram: [], levels: [], services: [] } });
      default: {
        if (!url.pathname.endsWith("/evidence")) return route.fulfill({ status: 404 });
        const episodeId = decodeURIComponent(url.pathname.split("/").at(-2) ?? "");
        evidenceRequests.push(episodeId);
        const old = episodeId === first.episode_id;
        const episode = old ? first : current;
        return route.fulfill({ json: {
          window_from: episode.window_from, window_to: episode.window_to,
          logs: old ? [] : [{
            log_id: "new-log", timestamp: current.window_from, service: "billing", level: "ERROR",
            trace_id: "b".repeat(32), span_id: "b".repeat(16), message: "Current episode evidence",
          }],
          traces: [{ trace_id: (old ? "a" : "b").repeat(32), status: old ? "not_found" : "unavailable" }],
          missing_logs: old ? 1 : 0, incomplete: old, truncated: false,
        } });
      }
    }
  });

  await page.goto(`/clusters/${clusterId}`);
  const timeline = page.getByRole("region", { name: "Timeline điều tra" });
  await expect(timeline.locator("time").first()).toHaveAttribute("datetime", current.detected_at);
  await expect(timeline.getByText(/^Múi giờ/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Tiếp nhận", exact: true })).toBeVisible();
  expect(evidenceRequests).toEqual([]);
  await page.getByText("Bằng chứng của đợt", { exact: true }).click();
  await expect(page.getByText("Current episode evidence")).toBeVisible();
  await expect(page.getByText("Jaeger chưa khả dụng", { exact: true })).toBeVisible();

  await page.getByText("Lịch sử các đợt", { exact: true }).click();
  await page.getByRole("button", { name: "Trang sau" }).click();
  await page.getByRole("button", { name: /^Đợt #1 · Đã đóng/ }).click();
  await expect(timeline.getByText("Không có mốc phát hiện")).toBeVisible();
  await expect(timeline.getByText(/first-operator tiếp nhận lúc/)).toBeVisible();
  await expect(timeline.getByText(/first-resolver đóng lúc/)).toBeVisible();
  await expect(timeline.getByText("Sự cố thật")).toBeVisible();
  await expect(timeline.getByText("Original failure")).toBeVisible();
  await expect(page.getByRole("button", { name: "Đóng sự cố", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Mở AI Assistant" }).click();
  const assistant = page.getByRole("region", { name: "Điều tra với AI Assistant" });
  await expect(assistant.getByText(/Hội thoại theo đợt #1/)).toBeVisible();
  await expect(assistant.getByText("Đợt đã đóng · Chỉ đọc")).toBeVisible();
  await expect(assistant.getByRole("button", { name: "Gửi câu hỏi" })).toHaveCount(0);
  await page.getByText("Bằng chứng của đợt", { exact: true }).click();
  await expect(page.getByText(/Không tìm thấy trace, có thể đã hết hạn/)).toBeVisible();
  await expect(page.getByText(/Không còn đọc được 1 log/)).toBeVisible();
  await expect(page.getByText("Current episode evidence")).toHaveCount(0);
  expect(evidenceRequests).toEqual(["recurring:3", "recurring:1"]);

  await page.getByRole("button", { name: /^Đợt hiện tại/ }).click();
  await expect(page.getByRole("button", { name: "Đóng sự cố", exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Đợt #1 · Đã đóng/ }).click();
  await page.getByText("Bằng chứng của đợt", { exact: true }).click();
  await page.getByRole("link", { name: "Tìm kiếm mở rộng theo service và thời gian" }).click();
  await expect(page.getByRole("heading", { name: "Search log", exact: true })).toBeVisible();
  await expect.poll(() => searchParams?.get("to")).toBe("2026-12-01T10:00:59.999Z");
  expect(searchParams?.get("from")).toBe("2026-12-01T10:00:00.000Z");
  expect(searchParams?.get("service")).toBe("billing");
});
