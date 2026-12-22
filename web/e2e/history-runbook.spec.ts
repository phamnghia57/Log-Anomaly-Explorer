import { expect, test } from "./mock-session-test";

test("dashboard renders score history and opens the runbook without navigating away", async ({ page }, testInfo) => {
  const now = new Date().toISOString();
  const cluster = {
    cluster_id: "local-history-check", signature: "downstream connection failed",
    score: 5, status: "alerted", log_ids: [], trace_ids: [],
    first_seen: now, last_seen: now, logs: [], logs_total: 0,
  };
  const points = [1, 3, 5].map((score, i) => ({
    cluster_id: cluster.cluster_id, score, status: i ? "alerted" : "normal",
    recorded_at: new Date(Date.now() - (2 - i) * 60_000).toISOString(),
  }));
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const runbookRequests: string[] = [];
  page.on("request", (request) => {
    if (/RunbookContent|runbook\.md\?raw/i.test(request.url())) runbookRequests.push(request.url());
  });
  await page.route("**/auth/refresh", (route) => route.fulfill({ json: {
    token: "local-browser-test", session_id: "test-session", expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  } }));
  await page.route(/\/clusters(?:[/?].*)?$/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = path.endsWith("/history") ? { cluster_id: cluster.cluster_id, points }
      : path.endsWith(cluster.cluster_id) ? cluster : { total: 1, clusters: [cluster] };
    await route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.goto("/?view=card");
  await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible({ timeout: 15_000 });
  const docs = page.getByRole("button", { name: "Runbook/Docs" });
  expect(runbookRequests).toHaveLength(0);
  await docs.click();
  const runbook = page.getByRole("dialog", { name: "Runbook/Docs" });
  await expect(runbook.getByRole("heading", { name: "Khi nhận được Alert" })).toBeVisible();
  await expect.poll(async () => {
    const box = await runbook.boundingBox();
    const viewport = page.viewportSize();
    return Boolean(box && viewport && box.x > 0 && box.y > 0
      && Math.abs(2 * box.x + box.width - viewport.width) <= 1
      && Math.abs(2 * box.y + box.height - viewport.height) <= 1);
  }).toBe(true);
  expect(runbookRequests.length).toBeGreaterThan(0);
  await expect(runbook.getByRole("table").first()).toBeVisible();
  const source = runbook.getByRole("link", { name: "Mở trên GitHub" });
  await expect(source).toHaveAttribute("href", "https://github.com/phamnghia57/Log-Anomaly-Explorer/blob/main/docs/task/runbook.md");
  await expect(source).toHaveAttribute("target", "_blank");
  await expect(runbook.getByRole("link", { name: /evidence và hướng dẫn kiểm thử/ }))
    .toHaveAttribute("href", "https://github.com/phamnghia57/Log-Anomaly-Explorer/blob/main/docs/evidence/10-jaeger-badger/README.md");
  await page.keyboard.press("Escape");
  await expect(runbook).toBeHidden();
  await expect(docs).toBeFocused();
  await expect(page).toHaveURL("/?view=card");
  const clusterButton = page.getByRole("button", { name: `Mở cụm ${cluster.signature}` });
  const card = clusterButton.locator("..");
  await expect(card).toContainText(cluster.signature);
  await expect(card.locator("canvas")).toBeVisible();
  await expect(card.locator("canvas")).toHaveCSS("height", "40px");
  await expect(card).not.toContainText("Kéo thanh để phóng to thời gian");
  await page.screenshot({ path: testInfo.outputPath("dashboard-history.png"), fullPage: true });
  // The compact chart must not intercept the card's detail action.
  await card.locator("canvas").scrollIntoViewIfNeeded();
  const chartBounds = await card.locator("canvas").boundingBox();
  expect(chartBounds).not.toBeNull();
  await page.mouse.click(chartBounds!.x + chartBounds!.width / 2, chartBounds!.y + chartBounds!.height / 2);
  const detail = page.getByRole("dialog", { name: "Chi tiết cụm" });
  await expect(detail.getByRole("heading", { name: "Xu hướng anomaly score" })).toBeVisible();
  // Use a short viewport so the chart reaches its minimum height and the sheet scrolls.
  await page.setViewportSize({ width: 1280, height: 320 });
  await expect.poll(() => detail.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100);
  await detail.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await detail.locator("canvas").hover({ position: { x: 160, y: 70 } });
  const scrollBeforeWheel = await detail.evaluate(el => el.scrollTop);
  await page.mouse.wheel(0, -110);
  await expect.poll(() => detail.evaluate(el => el.scrollTop), { timeout: 2500 })
    .toBeLessThan(scrollBeforeWheel);

  const historyCanvas = detail.locator("canvas");
  await historyCanvas.evaluate(canvas => canvas.scrollIntoView({ block: "end" }));
  const historyBounds = (await historyCanvas.boundingBox())!;
  const sliderY = historyBounds.y + historyBounds.height - 16;
  const startDrag = historyBounds.x + historyBounds.width - 20;
  await page.mouse.move(startDrag, sliderY);
  await page.mouse.down();
  await page.mouse.move(historyBounds.x + historyBounds.width * 0.6, sliderY, { steps: 5 });
  await page.mouse.up();

  // Exercise the extra space above the track.
  await page.mouse.move(historyBounds.x + historyBounds.width / 2, historyBounds.y + historyBounds.height - 38);
  const sliderPixels = () => historyCanvas.evaluate((canvas: HTMLCanvasElement) => {
    const height = Math.ceil(30 * canvas.height / canvas.clientHeight);
    const pixels = canvas.getContext("2d")!.getImageData(0, canvas.height - height, canvas.width, height).data;
    return pixels.reduce((hash, value) => Math.imul(hash ^ value, 16777619), 2166136261);
  });
  const sliderBeforeWheel = await sliderPixels();
  const panelBeforeSliderWheel = await detail.evaluate(el => el.scrollTop);
  await page.mouse.wheel(0, 150);
  await expect.poll(sliderPixels).not.toBe(sliderBeforeWheel);
  expect(await detail.evaluate(el => el.scrollTop)).toBe(panelBeforeSliderWheel);

  for (const direction of [1, -1]) {
    const previousPixels = await sliderPixels();
    await page.mouse.wheel(0, direction * 1200);
    await expect.poll(sliderPixels).not.toBe(previousPixels);
    const scrolledAtEdge = await historyCanvas.evaluate((canvas, deltaY) =>
      canvas.dispatchEvent(new WheelEvent("wheel", {
        bubbles: true, cancelable: true, deltaY,
        clientX: canvas.getBoundingClientRect().left + canvas.clientWidth / 2,
        clientY: canvas.getBoundingClientRect().bottom - 38,
      })), direction * 150);
    expect(scrolledAtEdge).toBe(false);
    expect(await detail.evaluate(el => el.scrollTop)).toBe(panelBeforeSliderWheel);
  }

  await detail.getByRole("link", { name: "Xem chi tiết đầy đủ" }).click();
  await expect(page).toHaveURL(`/clusters/${cluster.cluster_id}`);
  await expect(page.getByRole("heading", { name: "Incident View", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Xu hướng anomaly score" })).toBeVisible();
  await expect(page.locator("canvas")).toBeVisible();
  await expect(page.locator("canvas")).toHaveCSS("height", "360px");
  await expect(page.getByText("Kéo thanh để phóng to thời gian")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("incident-history.png"), fullPage: true });
  expect(errors).toEqual([]);
});

test("opens a full-width runbook from the mobile sidebar and restores focus on close", async ({ page }) => {
  const width = 390;
  await page.setViewportSize({ width, height: 740 });
  await page.goto("/system-status");
  await page.getByRole("button", { name: "Toggle Sidebar" }).click();
  const sidebar = page.getByRole("dialog", { name: "Sidebar" });
  const docs = sidebar.getByRole("button", { name: "Runbook/Docs" });
  await docs.click();
  const runbook = page.getByRole("dialog", { name: "Runbook/Docs" });
  await expect(runbook.getByRole("heading", { name: "Khi nhận được Alert" })).toBeVisible();
  await expect.poll(() => runbook.boundingBox()).toMatchObject({ x: 0, y: 0, width, height: 740 });
  await runbook.getByRole("heading", { name: "Liên hệ", exact: true }).scrollIntoViewIfNeeded();
  const close = runbook.getByRole("button", { name: "Đóng Runbook" });
  await expect(close).toBeInViewport();
  await close.click();
  await expect(runbook).toBeHidden();
  await expect(docs).toBeFocused();
});
