import { expect, test } from "./mock-session-test";

test("opens Search log with recent results and applies and clears a trace deep link", async ({ page }) => {
  const now = new Date().toISOString();
  const traceId = "0123456789abcdef0123456789abcdef";
  const log = {
    timestamp: now, service: "demo-web", level: "INFO", message: "Recent checkout log",
    trace_id: traceId, span_id: traceId.slice(0, 16),
  };
  const logs = [log, ...Array.from({ length: 24 }, (_, index) => ({ ...log, message: `Recent request ${index}` }))];
  const requests: URLSearchParams[] = [];

  await page.route("**/api/auth/refresh", route => route.fulfill({ json: {
    token: "search-test-token", session_id: "search-test-session",
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  } }));
  await page.route(/\/api\/clusters(?:\?.*)?$/, route => route.fulfill({ json: { total: 0, clusters: [] } }));
  await page.route(/\/api\/search\/aggregations(?:\?.*)?$/, route => route.fulfill({ json: {
    histogram: [], levels: [{ key: "INFO", count: 1 }], services: [{ key: "demo-web", count: 1 }],
  } }));
  await page.route(/\/api\/search(?:\?.*)?$/, route => {
    const filters = new URL(route.request().url()).searchParams;
    requests.push(filters);
    const results = filters.has("trace_id") ? [log] : logs;
    return route.fulfill({ json: { total: results.length, results } });
  });

  await page.goto("/");
  await page.getByRole("link", { name: "Search log", exact: true }).click();
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.getByText(log.message, { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Phân bố log theo thời gian" })).toBeVisible();
  // Leaving both bounds unset uses the Query API's last-24-hours default.
  expect(Object.fromEntries(requests[0])).toEqual({ limit: "100", offset: "0" });

  const latestRow = page.getByRole("row").filter({ hasText: log.message });
  await latestRow.getByRole("button", { name: traceId.slice(0, 12) }).click();
  await expect(page).toHaveURL(`/search?trace_id=${traceId}`);
  await expect(page.getByLabel("Trace ID")).toHaveValue(traceId);
  await expect.poll(() => requests.some(filters => filters.get("trace_id") === traceId)).toBe(true);

  await page.goBack();
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.getByLabel("Trace ID")).toHaveValue("");
  await expect(page.getByText(log.message, { exact: true })).toBeVisible();

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect.poll(async () => (await page.locator("main header").boundingBox())?.y).toBe(0);
});
