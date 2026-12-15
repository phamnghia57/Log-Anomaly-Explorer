import { expect, test } from "./mock-session-test";

test.use({ timezoneId: "Asia/Ho_Chi_Minh" });

test("suggests existing log values, accepts custom text, and applies a local-time preset", async ({ page }) => {
  const now = new Date("2026-12-06T10:30:00Z");
  const traceId = "0123456789abcdef0123456789abcdef";
  const logs = [
    { timestamp: now.toISOString(), service: "demo-web", level: "ERROR", trace_id: traceId, message: "Checkout failed" },
    { timestamp: now.toISOString(), service: "demo-mobile-api", level: "INFO", trace_id: "", message: "Loaded items" },
  ];
  const searches: URLSearchParams[] = [];
  const aggregations: URLSearchParams[] = [];

  await page.clock.setFixedTime(now);
  await page.route("**/api/auth/refresh", (route) => route.fulfill({ json: {
    token: "search-test-token", session_id: "search-test-session",
    expires_at: new Date(now.getTime() + 3_600_000).toISOString(),
  } }));
  await page.route(/\/api\/search(?:\?.*)?$/, (route) => {
    const params = new URL(route.request().url()).searchParams;
    searches.push(params);
    const results = params.has("q") ? [] : logs;
    return route.fulfill({ json: { total: results.length, results } });
  });
  await page.route(/\/api\/search\/aggregations(?:\?.*)?$/, (route) => {
    aggregations.push(new URL(route.request().url()).searchParams);
    return route.fulfill({ json: {
      histogram: [], levels: [], services: [{ key: "demo-worker", count: 2 }],
    } });
  });

  await page.goto("/search");
  await expect(page.getByText("2 kết quả", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Lọc service demo-worker" })).toBeVisible();
  const initialSearches = searches.length;
  const initialAggregations = aggregations.length;

  const service = page.getByRole("combobox", { name: "Service" });
  const trace = page.getByRole("combobox", { name: "Trace ID" });
  const keyword = page.getByRole("combobox", { name: "Từ khoá" });

  await service.click();
  await expect(page.getByRole("option", { name: "demo-worker" })).toBeVisible();
  await service.fill("WEB");
  await expect(page.getByRole("option", { name: "demo-mobile-api" })).toHaveCount(0);
  await service.press("ArrowDown");
  await service.press("Enter");
  await expect(service).toHaveValue("demo-web");
  await expect(service).toHaveAttribute("aria-expanded", "false");

  await trace.click();
  await page.getByRole("option", { name: traceId }).click();
  await expect(trace).toHaveValue(traceId);

  await keyword.click();
  await page.getByRole("option", { name: "Checkout failed" }).click();
  await expect(keyword).toHaveValue("Checkout failed");
  await keyword.fill("custom terms");
  await expect(page.getByRole("status").filter({ hasText: "Không có gợi ý phù hợp" })).toBeVisible();
  await keyword.press("Escape");
  await expect(keyword).toHaveValue("custom terms");

  await page.getByRole("combobox", { name: "Level" }).selectOption("ERROR");
  await page.getByRole("button", { name: "Chọn nhanh thời gian" }).click();
  await page.getByRole("menuitem", { name: "1 giờ qua" }).click();
  await expect(page.getByLabel("Từ thời điểm")).toHaveValue("2026-12-06T16:30");
  expect(searches).toHaveLength(initialSearches);
  expect(aggregations).toHaveLength(initialAggregations);

  await page.getByRole("button", { name: "Tìm kiếm" }).click();
  const expected = {
    service: "demo-web", trace_id: traceId, level: "ERROR", q: "custom terms",
    from: "2026-12-06T09:30:00.000Z",
  };
  await expect.poll(() => Object.fromEntries(searches.at(-1) ?? [])).toMatchObject(expected);
  await expect.poll(() => Object.fromEntries(aggregations.at(-1) ?? [])).toMatchObject(expected);
});
