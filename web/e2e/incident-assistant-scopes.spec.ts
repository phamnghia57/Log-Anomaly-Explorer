import { expect, test, type Page } from "@playwright/test";
import type { AssistantMessage, IncidentEpisode } from "../src/lib/api";

const clusterId = "assistant-scopes";
const first = {
  episode_id: `${clusterId}:1`, episode: 1, status: "open",
  window_from: "2026-12-01T10:00:00Z", window_to: "2026-12-01T10:01:00Z",
} satisfies IncidentEpisode;
const second = {
  episode_id: `${clusterId}:2`, episode: 2, status: "open",
  window_from: "2026-12-02T09:00:00Z", window_to: "2026-12-02T09:03:00Z",
} satisfies IncidentEpisode;
const reply = {
  role: "assistant", content: "Kết luận riêng của đợt một", created_at: "2026-12-01T10:05:00Z",
} satisfies AssistantMessage;

async function mockConversations(page: Page) {
  const state = {
    current: first as IncidentEpisode | null, failLoads: false, postStatus: 409, clusterReads: 0,
    holdFirstRead: undefined as Promise<void> | undefined,
  };
  const saved = new Map<string | null, AssistantMessage[]>([
    [null, [{ role: "assistant", content: "Hội thoại được lưu trước khi tách đợt", created_at: first.window_from }]],
  ]);
  const reads: (string | null)[] = [];
  const sends: (string | null)[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const episodeId = url.searchParams.get("episode_id");
    if (url.pathname === "/api/auth/refresh") return route.fulfill({ json: {
      token: "assistant-scopes-test", session_id: "assistant-scopes-session",
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    } });
    if (url.pathname === `/api/clusters/${clusterId}`) {
      state.clusterReads++;
      return route.fulfill({ json: {
        cluster_id: clusterId, status: "alerted", service: "billing", signature: "Simulated timeout", score: 4,
        first_seen: first.window_from, last_seen: second.window_to, logs: [], logs_total: 0, trace_ids: [],
        incident: state.current,
      } });
    }
    if (url.pathname.endsWith("/episodes")) return route.fulfill({ json: {
      current: state.current, next_before: null,
      history: state.current?.episode === 2 ? [{ ...first, status: "resolved", resolved_at: first.window_to }] : [],
    } });
    if (url.pathname.endsWith("/history")) return route.fulfill({ json: { points: [] } });
    if (url.pathname.endsWith("/conversation/messages")) {
      sends.push(episodeId);
      return route.fulfill({ status: state.postStatus, json: { detail: "test send failure" } });
    }
    if (url.pathname.endsWith("/conversation")) {
      reads.push(episodeId);
      if (episodeId === first.episode_id) await state.holdFirstRead;
      if (state.failLoads) return route.fulfill({ status: 503, json: { detail: "test load failure" } });
      return route.fulfill({ json: {
        cluster_id: clusterId, episode_id: episodeId ?? undefined, messages: saved.get(episodeId) ?? [],
      } });
    }
    return route.fulfill({ status: 404 });
  });
  return { state, saved, reads, sends };
}

test("keeps an in-flight reply with its original episode when a recurrence changes the visible chat", async ({ page }) => {
  await page.clock.install();
  const { state, saved, reads } = await mockConversations(page);
  await page.addInitScript(({ clusterId, episodeId, reply }) => {
    localStorage.setItem("lae-dashboard-auto-refresh", "10s");
    const fetchNext = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
      if (!url.pathname.endsWith(`/assistant/clusters/${clusterId}/conversation/messages`)
          || url.searchParams.get("episode_id") !== episodeId) return fetchNext(input, init);
      const content = JSON.parse(String(init?.body)).message;
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          const send = (event: object) =>
            controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
          send({ delta: "Đang trả lời cho đợt một" });
          window.addEventListener("assistant-finish-first", () => {
            send({ conversation: { cluster_id: clusterId, episode_id: episodeId,
              messages: [{ role: "user", content, created_at: reply.created_at }, reply] } });
            controller.close();
          }, { once: true });
          init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason), { once: true });
        },
      }), { headers: { "Content-Type": "text/event-stream" } }));
    };
  }, { clusterId, episodeId: first.episode_id, reply });
  await page.goto(`/clusters/${clusterId}`);
  await page.getByRole("button", { name: "Mở AI Assistant" }).click();

  const panel = page.getByRole("region", { name: "Điều tra với AI Assistant" });
  const prompt = panel.getByPlaceholder("Hỏi về nguyên nhân, cách sửa…");
  await expect(panel.getByText(/Hội thoại theo đợt #1/)).toBeVisible();
  await prompt.fill("Câu hỏi cho đợt một");
  await panel.getByRole("button", { name: "Lịch sử trò chuyện" }).click();
  await panel.getByRole("button", { name: /Lịch sử cũ/ }).click();
  await expect(panel.getByText("Hội thoại được lưu trước khi tách đợt")).toBeVisible();
  await expect(prompt).toHaveCount(0);
  await panel.getByRole("button", { name: "Về hội thoại theo đợt" }).click();
  await expect(prompt).toHaveValue("Câu hỏi cho đợt một");
  await panel.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(panel.getByText("Đang trả lời cho đợt một", { exact: true })).toBeVisible();

  await panel.getByRole("button", { name: "Thu nhỏ AI Assistant" }).click();
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "Mở AI Assistant" }).click();
  await expect(panel.getByText("Đang trả lời cho đợt một", { exact: true })).toBeVisible();

  state.current = second;
  await page.clock.fastForward(11_000);
  await expect(panel.getByText(/Hội thoại theo đợt #2/)).toBeVisible();
  await prompt.fill("Tin nháp riêng của đợt hai");
  const scrollBefore = await page.evaluate(() => window.scrollY);
  // The server persists the turn before sending the final SSE event.
  saved.set(first.episode_id, [
    { role: "user", content: "Câu hỏi cho đợt một", created_at: reply.created_at }, reply,
  ]);
  let releaseFirstRead!: () => void;
  state.holdFirstRead = new Promise<void>((resolve) => { releaseFirstRead = resolve; });
  await page.evaluate(() => window.dispatchEvent(new Event("assistant-finish-first")));
  await expect(prompt).toHaveValue("Tin nháp riêng của đợt hai");
  await expect(panel.getByText(reply.content!, { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);

  await page.getByText("Lịch sử các đợt", { exact: true }).click();
  await page.getByRole("button", { name: /^Đợt #1 · Đã đóng/ }).click();
  // Reopening starts a GET. The saved reply must already be visible from the SSE cache.
  await expect(panel.getByText(reply.content!, { exact: true })).toBeVisible();
  releaseFirstRead();
  await expect(panel.getByText("Đợt đã đóng · Chỉ đọc")).toBeVisible();
  await expect(prompt).toHaveCount(0);
  await panel.getByRole("button", { name: "Lịch sử trò chuyện" }).click();
  await panel.getByRole("button", { name: /^Đợt hiện tại/ }).click();
  await expect(page.getByRole("button", { name: /^Đợt hiện tại/ })).toHaveAttribute("aria-pressed", "true");
  await expect(prompt).toHaveValue("Tin nháp riêng của đợt hai");

  await page.reload();
  await page.getByRole("button", { name: "Mở AI Assistant" }).click();
  await expect(panel.getByText(/Hội thoại theo đợt #2/)).toBeVisible();
  await expect(prompt).toHaveValue("");
  await page.getByText("Lịch sử các đợt", { exact: true }).click();
  await page.getByRole("button", { name: /^Đợt #1 · Đã đóng/ }).click();
  await expect(panel.getByText(reply.content!, { exact: true })).toBeVisible();
  expect(reads).toContain(null);
  expect(reads).toContain(second.episode_id);
});

test("displays saved senders, unknown authors and AI labels for the selected episode", async ({ page }) => {
  const { saved, state } = await mockConversations(page);
  state.current = second;
  saved.set(first.episode_id, [
    { role: "user", content: "Hỏi trước khi cập nhật", created_at: first.window_from },
    { role: "user", content: "Kiểm tra log", created_at: first.window_from,
      author: { username: "manhpd", display_name: "Mạnh" } },
    reply,
  ]);
  await page.goto(`/clusters/${clusterId}`);
  await page.getByRole("button", { name: "Mở AI Assistant" }).click();
  const panel = page.getByRole("region", { name: "Điều tra với AI Assistant" });
  await panel.getByRole("button", { name: "Lịch sử trò chuyện" }).click();
  await panel.getByRole("button", { name: /^Đợt #1 · Đã đóng/ }).click();
  const log = panel.getByRole("log");
  await expect(log).toContainText("Mạnh (@manhpd)");
  await expect(log).toContainText("Không rõ người gửi");
  await expect(log).toContainText("AI Assistant");
  await expect(page.getByRole("heading", { name: "Đợt #1 · Đã đóng" })).toBeVisible();
});

test("handles load errors and a closed-episode conflict without falling back to cluster chat", async ({ page }) => {
  const { state, reads, sends } = await mockConversations(page);
  state.failLoads = true;
  await page.goto(`/clusters/${clusterId}`);
  await page.getByRole("button", { name: "Mở AI Assistant" }).click();
  const panel = page.getByRole("region", { name: "Điều tra với AI Assistant" });
  await expect(panel.getByRole("alert")).toContainText("Không tải được hội thoại này.");
  await expect(panel.getByText("Đợt này chưa có tin nhắn.")).toHaveCount(0);
  state.failLoads = false;
  await panel.getByRole("button", { name: "Thử tải lại hội thoại" }).click();
  await expect(panel.getByText("Đợt này chưa có tin nhắn.")).toBeVisible();

  state.postStatus = 503;
  const prompt = panel.getByPlaceholder("Hỏi về nguyên nhân, cách sửa…");
  await prompt.fill("Câu hỏi chưa gửi được");
  await panel.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(panel.getByRole("alert")).toContainText("AI Assistant chưa trả lời được câu hỏi này.");
  await expect(prompt).toHaveValue("Câu hỏi chưa gửi được");

  state.postStatus = 409;
  state.current = { ...first, status: "resolved" };
  const clusterReads = state.clusterReads;
  await panel.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(panel.getByRole("alert")).toContainText("Câu hỏi vẫn được giữ ở đợt này.");
  await expect(panel.getByText("Đợt đã đóng · Chỉ đọc")).toBeVisible();
  await expect(panel.getByText("Tin nháp: Câu hỏi chưa gửi được")).toBeVisible();
  expect(state.clusterReads).toBeGreaterThan(clusterReads);
  expect(sends).toEqual([first.episode_id, first.episode_id]);
  expect(reads).not.toContain(null);
});

test("opens legacy chat read-only when the current episode is unavailable", async ({ page }) => {
  const { state, reads } = await mockConversations(page);
  state.current = null;
  await page.goto(`/clusters/${clusterId}`);
  await page.getByRole("button", { name: "Mở AI Assistant" }).click();
  const panel = page.getByRole("region", { name: "Điều tra với AI Assistant" });
  await expect(panel.getByText(/Chưa xác định được đợt hiện tại/)).toBeVisible();
  expect(reads).toEqual([]);
  await panel.getByRole("button", { name: "Lịch sử trò chuyện" }).click();
  await panel.getByRole("button", { name: /Lịch sử cũ/ }).click();
  await expect(panel.getByText("Hội thoại được lưu trước khi tách đợt")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Gửi câu hỏi" })).toHaveCount(0);
  expect([...new Set(reads)]).toEqual([null]);
});
