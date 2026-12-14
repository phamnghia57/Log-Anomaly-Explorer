import { expect, test, type Page } from "@playwright/test";
import type { AssistantMessage, IncidentEpisode } from "../src/lib/api";

const clusterId = "layout-fixture";
const traceId = "0123456789abcdef0123456789abcdef";
const validationMessage = "Simulated validation failure: required item data is invalid";
const savedReply = [
  "**Bằng chứng**",
  "",
  "- Log thứ nhất",
  "",
  "```text",
  "RuntimeError: lỗi mô phỏng",
  "```",
  "",
  "[Trace an toàn](https://example.com/trace)",
  "[Liên kết bị chặn](javascript:void(0))",
  "<img src='https://example.com/ignored.png'>",
  "",
  ...Array.from({ length: 35 }, () => "Nội dung cho phép đọc lại tin nhắn cũ."),
].join("\n");

async function mockIncident(
  page: Page,
  replyReady = Promise.resolve(),
  fixture?: { messages: AssistantMessage[]; incident: IncidentEpisode },
) {
  const now = new Date().toISOString();
  const incident = fixture?.incident ?? {
    episode_id: `${clusterId}:1`, episode: 1, status: "open", window_from: now, window_to: now,
  };
  const messages = fixture?.messages ?? [
    { role: "user", content: "**văn bản người dùng**", created_at: now },
    { role: "assistant", content: savedReply, created_at: now },
  ];
  const logs = Array.from({ length: 109 }, (_, index) => ({
    log_id: String(index), service: "demo-web", message: index === 0 ? validationMessage : "longLogToken".repeat(35),
    timestamp: now, level: "ERROR", trace_id: traceId, span_id: traceId.slice(0, 16),
    metadata: index === 0 ? { method: "POST" } : undefined,
  }));
  await page.route("**/api/**", async (route) => {
    const { pathname: path, searchParams } = new URL(route.request().url());
    const episodeId = searchParams.get("episode_id");
    const scope = episodeId ? { episode_id: episodeId } : {};
    if (path === "/api/auth/refresh") {
      return route.fulfill({ json: {
        token: "layout-test", session_id: "layout-session",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      } });
    }
    if (path.endsWith("/conversation/messages")) {
      await replyReady;
      const content = ["**Kết luận mới**", ...Array(20).fill("Bằng chứng từ log mới.")].join("\n\n");
      const reply = { role: "assistant", content, created_at: now };
      const conversation = { cluster_id: clusterId, ...scope, messages: [...messages, reply] };
      return route.fulfill({
        contentType: "text/event-stream",
        body: `data: ${JSON.stringify({ delta: reply.content })}\n\ndata: ${JSON.stringify({ conversation })}\n\n`,
      });
    }
    if (path.endsWith("/conversation")) return route.fulfill({ json: { cluster_id: clusterId, ...scope, messages } });
    if (path.endsWith("/history")) return route.fulfill({ json: { cluster_id: clusterId, points: [] } });
    if (path === `/api/clusters/${clusterId}`) {
      const offset = Number(searchParams.get("logs_offset"));
      const limit = Number(searchParams.get("logs_limit") ?? 100);
      return route.fulfill({ json: {
        cluster_id: clusterId, status: "anomalous", service: "demo-web",
        signature: "LongIncidentPattern".repeat(22), score: 9, log_ids: logs.map(log => log.log_id),
        first_seen: now, last_seen: now, trace_ids: [traceId], logs: logs.slice(offset, offset + limit), logs_total: logs.length,
        incident,
      } });
    }
    return route.fulfill({ json: {} });
  });
}

async function pageFitsViewport(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
}

test("sidebar fits and logo stays centered as Incident View changes width", async ({ page }) => {
  await page.setViewportSize({ width: 1050, height: 720 });
  await mockIncident(page);
  await page.goto(`/clusters/${clusterId}`);
  await expect(page.getByRole("heading", { name: "Log trong cụm", exact: false })).toBeVisible();
  const toggle = page.getByRole("button", { name: "Toggle Sidebar" });
  const sidebar = page.locator("[data-slot=sidebar]");
  for (const state of ["collapsed", "expanded", "collapsed"]) {
    await toggle.click();
    await expect(sidebar).toHaveAttribute("data-state", state);
    await expect.poll(() => pageFitsViewport(page)).toBe(true);
  }
  await expect.poll(() => sidebar.evaluate(element => {
    const rail = element.querySelector("[data-slot=sidebar-container]")!.getBoundingClientRect();
    const logo = element.querySelector("[data-slot=sidebar-header] span")!.getBoundingClientRect();
    return Math.abs((rail.left + rail.right) / 2 - (logo.left + logo.right) / 2);
  })).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 390, height: 760 });
  await toggle.click();
  const mobileSidebar = page.getByRole("dialog", { name: "Sidebar" });
  await expect(mobileSidebar).toBeVisible();
  await expect.poll(() => mobileSidebar.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await mobileSidebar.press("Escape");
  await expect(mobileSidebar).toBeHidden();
  await expect.poll(() => pageFitsViewport(page)).toBe(true);
});

test("opens formatted chat above the log table without scrolling Incident View", async ({ page }) => {
  const resizeErrors: string[] = [];
  page.on("pageerror", error => {
    if (error.message.includes("ResizeObserver loop")) resizeErrors.push(error.message);
  });
  await mockIncident(page);
  await page.goto(`/clusters/${clusterId}`);
  const header = page.locator("main header");
  const prompt = page.getByPlaceholder("Hỏi về nguyên nhân, cách sửa…");
  const assistant = page.getByRole("region", { name: "Điều tra với AI Assistant" });
  await expect(assistant).toHaveCount(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.getByRole("heading", { name: /Log trong cụm/ }).scrollIntoViewIfNeeded();
  await expect(page.locator("tbody tr").first()).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(10);
  await expect(page.getByRole("heading", { name: /1–10\/109/ })).toBeVisible();

  const beforeOpen = await page.evaluate(() => window.scrollY);
  await page.getByRole("button", { name: "Mở AI Assistant" }).click();
  await expect(assistant.getByText(/Hội thoại theo đợt #1/)).toBeVisible();
  await expect(assistant.getByText(/Giờ địa phương/)).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(beforeOpen);
  await expect.poll(async () => Math.abs((await header.boundingBox())?.y ?? 100)).toBeLessThanOrEqual(1);
  await expect(prompt).toBeInViewport();
  await expect(page.locator("strong", { hasText: "Bằng chứng" })).toBeVisible();
  await expect(page.locator("pre code", { hasText: "RuntimeError: lỗi mô phỏng" })).toBeVisible();
  await expect(page.getByText("**văn bản người dùng**", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Trace an toàn" })).toHaveAttribute("href", "https://example.com/trace");
  await expect(page.locator('a[href^="javascript:"], img[src$="ignored.png"], [data-slot=scroll-area]')).toHaveCount(0);
  expect(await page.locator("main").evaluate(main =>
    [...main.querySelectorAll("*")].filter(element =>
      /^(auto|scroll)$/.test(getComputedStyle(element).overflowY)
      && element.scrollHeight - element.clientHeight > 2
    ).length
  )).toBe(0);
  await prompt.fill("Tin nháp");
  await prompt.press("Escape");
  await expect(assistant).toBeHidden();
  await expect(page.getByRole("button", { name: "Mở AI Assistant" })).toBeFocused();
  await page.getByRole("button", { name: "Mở AI Assistant" }).click();
  await expect(prompt).toHaveValue("Tin nháp");
  expect(resizeErrors).toEqual([]);
});

test.describe("assistant conversation timestamps", () => {
  test.use({ timezoneId: "Asia/Ho_Chi_Minh" });

  test("shows local evidence, expandable references and the original answer on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 740 });
    const stamp = "2026-12-14T07:07:59.762683+00:00";
    const id = "0e004baa5a707e2077bb82c704464b13";
    const path = "/app/demo-app/src/main.py";
    const content = [
      "**Bằng chứng** (07:07:31.851360 → 07:07:59.763683 UTC)",
      "",
      `- [${stamp}] trace_id=${id}`,
      `- File "${path}", line 189 · 07:07:59.138254`,
      "- 10:00:00 chưa rõ múi giờ.",
      "- 07:07:40.123 UTC+07:00",
      "- 07:07 UTC",
      "",
      "```", stamp, "```",
    ].join("\n");
    await mockIncident(page, undefined, {
      incident: {
        episode_id: `${clusterId}:1`, episode: 1, status: "resolved",
        window_from: "2026-12-14T07:07:31.851360Z", window_to: "2026-12-14T07:07:59.763683Z",
      },
      messages: [
        { role: "user", content: stamp, created_at: "2026-12-14T07:09:49Z" },
        { role: "assistant", content, created_at: "2026-12-14T07:09:51Z" },
      ],
    });
    await page.goto(`/clusters/${clusterId}`);
    await page.getByRole("button", { name: "Mở AI Assistant" }).click();
    const list = page.getByRole("log", { name: "Tin nhắn" });
    await expect(list).toContainText("14:07:31 – 14:07:59");
    await expect(list.getByTitle(stamp)).toHaveText("14/12/2026 14:07:59");
    await expect(list.getByTitle("07:07:59.138254")).toHaveText("14:07:59");
    await expect(list).toContainText("10:00:00 chưa rõ múi giờ.");
    await expect(list).toContainText("07:07:40.123 UTC+07:00");
    await expect(list.getByTitle("07:07 UTC")).toHaveText("14:07");
    await expect(list.getByText(stamp, { exact: true })).toHaveCount(2);
    await expect(list.getByTitle(path)).toHaveText("main.py");
    await expect(list.getByTitle(id)).not.toHaveText(id);
    await list.getByTitle(id).click();
    const popover = page.getByRole("dialog", { name: "ID" });
    await expect(popover.getByText(id, { exact: true })).toBeVisible();
    await expect(popover.getByRole("button", { name: "Sao chép ID" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden();
    await expect(list).toBeVisible();
    expect(await list.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await list.getByRole("button", { name: "Xem bản gốc" }).click();
    await expect(list.locator("pre")).toHaveText(content);
    await list.getByRole("button", { name: "Xem bản dễ đọc" }).click();
    await expect(list.getByTitle(path)).toBeVisible();
  });

  test("shows earlier messages and adds the latest timestamp only after the stream is saved", async ({ page }) => {
    const windowFrom = "2026-12-05T17:03:00Z";
    const messages = [
      { role: "user", content: "Câu hỏi đã lưu", created_at: "2026-12-05T16:58:00Z" },
      { role: "assistant", content: "Kết luận cũ", created_at: "2026-12-05T16:59:00Z" },
      { role: "user", content: "Tin nhắn cũ thiếu ngày", created_at: "" },
      { role: "assistant", content: "Ngày lưu không hợp lệ", created_at: "invalid" },
    ] satisfies AssistantMessage[];
    const reply = { role: "assistant", content: "**Kết luận mới**", created_at: "2026-12-05T17:08:00Z" };
    await mockIncident(page, undefined, { messages, incident: {
      episode_id: `${clusterId}:2`, episode: 2, status: "open", window_from: windowFrom, window_to: "2026-12-05T17:06:00Z",
    } });
    await page.addInitScript(({ clusterId, messages, reply }) => {
      const originalFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const parsed = new URL(url, window.location.href);
        if (!parsed.pathname.endsWith(`/assistant/clusters/${clusterId}/conversation/messages`)) {
          return originalFetch(input, init);
        }
        const stream = new ReadableStream({
          start(controller) {
            const send = (event: object) =>
              controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
            send({ delta: reply.content });
            window.addEventListener("assistant-test-save", () => {
              send({ conversation: { cluster_id: clusterId, episode_id: parsed.searchParams.get("episode_id"), messages: [...messages, reply] } });
              controller.close();
            }, { once: true });
          },
        });
        return Promise.resolve(new Response(stream, { headers: { "Content-Type": "text/event-stream" } }));
      };
    }, { clusterId, messages, reply });

    await page.goto(`/clusters/${clusterId}`);
    await page.getByRole("button", { name: "Mở AI Assistant" }).click();
    const assistant = page.getByRole("region", { name: "Điều tra với AI Assistant" });
    await expect(assistant.getByText(/Hội thoại theo đợt #2/)).toBeVisible();
    const timestamp = (value: string) => assistant.locator(`time[datetime="${value}"]`);
    await expect(timestamp(windowFrom)).toHaveText("06/12/2026 00:03:00");
    await expect(assistant.getByText("Câu hỏi đã lưu", { exact: true })).toBeVisible();
    await expect(timestamp(messages[0].created_at)).toHaveText("05/12/2026 23:58:00");
    await expect(timestamp(messages[1].created_at)).toHaveText("05/12/2026 23:59:00");
    await expect(assistant.getByText("Không rõ thời điểm", { exact: true })).toHaveCount(2);

    await assistant.getByPlaceholder("Hỏi về nguyên nhân, cách sửa…").fill("Kiểm tra đợt mới");
    await assistant.getByRole("button", { name: "Gửi câu hỏi" }).click();
    await expect(assistant.getByText("AI đang trả lời…", { exact: true })).toBeVisible();
    await expect(assistant.locator("strong", { hasText: "Kết luận mới" })).toBeVisible();
    await expect(timestamp(reply.created_at)).toHaveCount(0);
    await expect(assistant.getByText("Không rõ thời điểm", { exact: true })).toHaveCount(2);

    await page.evaluate(() => window.dispatchEvent(new Event("assistant-test-save")));
    await expect(timestamp(reply.created_at)).toHaveText("06/12/2026 00:08:00");
    await expect(assistant.getByText("AI đang trả lời…", { exact: true })).toBeHidden();
    await expect(assistant.getByText("Câu hỏi đã lưu", { exact: true })).toBeVisible();
  });
});

test("pages cluster logs locally and fetches the next batch only when needed", async ({ page }) => {
  await mockIncident(page);
  const offsets: number[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === `/api/clusters/${clusterId}`) offsets.push(Number(url.searchParams.get("logs_offset")));
  });
  await page.goto(`/clusters/${clusterId}`);
  const section = page.getByRole("region", { name: "Log trong cụm" });
  const button = (name: string) => section.getByRole("button", { name, exact: true });
  await expect(button("Trang trước")).toBeDisabled();
  // Ignore initial requests, including the development StrictMode remount.
  offsets.length = 0;
  await button("Trang 5").click();
  await expect(section.getByRole("heading")).toContainText("41–50/109");
  await button("Trang 7").click();
  await button("Trang 9").click();
  await button("Trang sau").click();
  await expect(section.getByRole("heading")).toContainText("91–100/109");
  expect(offsets).toEqual([]);
  await button("Trang sau").click();
  await expect(section.getByRole("heading")).toContainText("101–109/109");
  await expect(section.locator("tbody tr")).toHaveCount(9);
  await expect(button("Trang sau")).toBeDisabled();
  await button("Trang trước").click();
  await expect(section.locator("tbody tr")).toHaveCount(10);
  expect(offsets).toEqual([100]);
});

test("incident log messages stay aligned and can open details on narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await mockIncident(page);
  await page.goto(`/clusters/${clusterId}`);
  const message = page.getByRole("cell", { name: new RegExp(validationMessage) });
  const heading = page.getByRole("columnheader", { name: "Message" });
  await message.scrollIntoViewIfNeeded();
  await expect.poll(async () => {
    const cell = await message.boundingBox();
    const header = await heading.boundingBox();
    return cell && header && cell.width > 160
      && Math.abs(cell.x - header.x) < 1 && Math.abs(cell.width - header.width) < 1;
  }).toBe(true);

  await page.setViewportSize({ width: 390, height: 760 });
  await expect.poll(() => pageFitsViewport(page)).toBe(true);
  const tableScroll = page.locator("[data-slot=table-container]").filter({ has: heading });
  await expect.poll(() => tableScroll.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await message.click();
  await expect(page.getByRole("dialog").getByText(validationMessage, { exact: true })).toBeVisible();
});

test("a reply completes without pulling the reader away from older messages", async ({ page }) => {
  let finishReply!: () => void;
  const reply = new Promise<void>(resolve => { finishReply = resolve; });
  await mockIncident(page, reply);
  await page.goto(`/clusters/${clusterId}`);
  await page.getByRole("button", { name: "Mở AI Assistant" }).click();
  const prompt = page.getByPlaceholder("Hỏi về nguyên nhân, cách sửa…");
  await prompt.fill("Hỏi thử");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(page.getByRole("button", { name: "Dừng", exact: true })).toBeVisible();
  await expect(prompt).toBeInViewport();
  const list = page.getByRole("log", { name: "Tin nhắn" });
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await list.evaluate(el => {
    el.addEventListener("scroll", event => event.stopImmediatePropagation(), { capture: true, once: true });
    el.scrollTop = 0;
  });
  finishReply();
  await expect(page.locator("strong", { hasText: "Kết luận mới" })).toBeVisible();
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(0);
});

test("the chat follows a long reply while the reader stays near the composer", async ({ page }) => {
  let finishReply!: () => void;
  const reply = new Promise<void>(resolve => { finishReply = resolve; });
  await mockIncident(page, reply);
  await page.goto(`/clusters/${clusterId}`);
  await page.getByRole("button", { name: "Mở AI Assistant" }).click();
  const prompt = page.getByPlaceholder("Hỏi về nguyên nhân, cách sửa…");
  await prompt.fill("Hỏi thử");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(page.getByRole("button", { name: "Dừng", exact: true })).toBeVisible();
  await expect(prompt).toBeInViewport();
  const list = page.getByRole("log", { name: "Tin nhắn" });
  const beforeReply = await list.evaluate(el => el.scrollTop);
  finishReply();
  await expect(prompt).toBeEnabled();
  await expect(prompt).toBeInViewport();
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(beforeReply);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
