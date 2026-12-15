import { expect, test } from "./mock-session-test";

test.beforeEach(async ({ page }) => {
  await page.route("**/auth/refresh", (route) => route.fulfill({ status: 401, json: { detail: "Unauthorized" } }));
});

test("follows the system theme and remembers an explicit choice across reloads", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/system-status");

  const root = page.locator("html");
  const menu = page.getByRole("button", { name: "Chế độ giao diện" });
  await expect(root).toHaveClass(/\bdark\b/);
  await menu.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "Hệ thống" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "Sáng" }).press("Enter");
  await expect(root).toHaveClass(/\blight\b/);

  await page.reload();
  await expect(root).toHaveClass(/\blight\b/);
  await menu.click();
  await expect(page.getByRole("menuitemradio", { name: "Sáng" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "Hệ thống" }).click();
  await expect(root).toHaveClass(/\bdark\b/);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveClass(/\blight\b/);
});

test("keeps the theme across login and logout on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.route("**/auth/login", (route) => route.fulfill({ json: {
    token: "theme-test-token", session_id: "theme-test-session",
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  } }));
  await page.route("**/auth/logout", (route) => route.fulfill({ status: 204 }));
  await page.route(/\/clusters(?:\?.*)?$/, (route) => route.fulfill({ json: { total: 0, clusters: [] } }));

  await page.goto("/login");
  const root = page.locator("html");
  const menu = page.getByRole("button", { name: "Chế độ giao diện" });
  await expect(root).toHaveClass(/\blight\b/);
  await menu.click();
  await page.getByRole("menuitemradio", { name: "Tối" }).click();
  await expect(root).toHaveClass(/\bdark\b/);

  await page.getByLabel("Tên đăng nhập").fill("test-admin");
  await page.getByLabel("Mật khẩu").fill("test-password");
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page).toHaveURL("/?view=card");
  await expect(menu).toBeVisible();
  await expect(root).toHaveClass(/\bdark\b/);

  await page.getByRole("button", { name: "Menu quản trị" }).click();
  await page.getByRole("menuitem", { name: "Đăng xuất" }).click();
  await expect(page).toHaveURL("/login");
  await expect(root).toHaveClass(/\bdark\b/);
  await menu.click();
  await expect(page.getByRole("menuitemradio", { name: "Tối" })).toHaveAttribute("aria-checked", "true");
});
