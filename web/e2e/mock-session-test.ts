import { expect, test as base } from "@playwright/test";
import { triagePath, triageResponse } from "./triage-fixture";

// Only for specs that issue fake access tokens. Shared UI requests would otherwise
// reach the integration server, get a real 401 and sign the test user out.
export const test = base.extend({
  context: async ({ context }, runTest) => {
    await context.route("**/api/auth/profile",
      route => route.fulfill({ json: { username: "test-admin", display_name: "test-admin" } }));
    await context.route((url) => url.pathname === "/api/clusters/triage/notifications",
      route => route.fulfill({ json: { total: 0, items: [] } }));
    await context.route("**/api/clusters/triage/assignees",
      route => route.fulfill({ json: { viewer: "test-admin", usernames: ["test-admin"] } }));
    await context.route(triagePath, route => route.fulfill({
      json: triageResponse([], new URL(route.request().url()).searchParams),
    }));
    await runTest(context);
  },
});

export { expect };
