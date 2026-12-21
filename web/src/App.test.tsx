import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AdminMenu } from "@/components/auth/AdminMenu";
import { AUTH_STORAGE_KEY, clearSession, getSession, restoreSession, saveSession, SESSION_EXPIRED_MESSAGE } from "@/lib/auth";
import App from "./App";

const session = () => ({ token: "test-admin-token", session_id: "test-session", expires_at: new Date(Date.now() + 3_600_000).toISOString() });

function emptyApiResponse(url: string) {
  const path = new URL(url, "http://test").pathname;
  if (path.endsWith("/clusters/triage/notifications")) return Response.json({ total: 0, items: [] });
  if (path.endsWith("/search")) return Response.json({ total: 0, results: [] });
  if (path.endsWith("/search/aggregations")) return Response.json({ histogram: [], levels: [], services: [] });
  return Response.json({ total: 0, clusters: [] });
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{JSON.stringify({
    path: `${location.pathname}${location.search}${location.hash}`, state: location.state,
  })}</div>;
}

describe("frontend authentication integration", () => {
  beforeAll(async () => {
    await Promise.all([import("@/pages/DashboardPage"), import("@/pages/SearchPage"),
      import("@/pages/ClusterDetailPage"), import("@/pages/SystemStatusPage"), import("@/pages/LoginPage")]);
  });
  const fetchMock = vi.fn();
  let queryClient: QueryClient;

  function renderApp(path = "/", state?: unknown) {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[{ pathname: path.split(/[?#]/)[0],
          search: path.includes("?") ? `?${path.split("?")[1].split("#")[0]}` : "",
          hash: path.includes("#") ? `#${path.split("#")[1]}` : "", state }]}>
          <TooltipProvider><App /><LocationProbe /></TooltipProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  function cachePrivateState() {
    queryClient.setQueryData(["private-log"], { message: "private" });
    queryClient.getMutationCache().build(queryClient, { mutationKey: ["private-mutation"] });
  }

  function expectEmptyCache() {
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
  }

  beforeEach(() => {
    clearSession();
    localStorage.clear();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0 } } });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("matchMedia", vi.fn(() => ({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    })));
    fetchMock.mockImplementation(async (url: string) => emptyApiResponse(url));
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
    clearSession();
    localStorage.clear();
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each(["/", "/search?trace_id=abc#results", "/clusters/c1"])(
    "redirects anonymous users from %s before rendering or fetching protected data", async (path) => {
      renderApp(path);

      expect(await screen.findByRole("heading", { name: "Đăng nhập quản trị" })).toBeVisible();
      expect(JSON.parse(screen.getByTestId("location").textContent!)).toEqual({ path: "/login", state: { from: path } });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("pauses assignment polling in a hidden tab and refreshes on return", async () => {
    vi.useFakeTimers();
    saveSession(session());
    const polls = () => fetchMock.mock.calls.filter(([url]) => url.includes("/triage/notifications"));
    try {
      renderApp("/search");
      await act(async () => { await vi.advanceTimersByTimeAsync(5); });
      expect(polls()).toHaveLength(1);
      focusManager.setFocused(false);
      await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
      expect(polls()).toHaveLength(1);
      await act(async () => { focusManager.setFocused(true); await vi.advanceTimersByTimeAsync(5); });
      expect(polls()).toHaveLength(2);
    } finally {
      focusManager.setFocused(undefined);
    }
  });

  it("allows an admin to load the dashboard and use the existing sidebar navigation", async () => {
    const current = session();
    saveSession(current);
    renderApp();
    const user = userEvent.setup();

    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeVisible();
    await waitFor(() => expect(queryClient.getQueriesData({ queryKey: ["clusters"] }).map(([, data]) => data))
      .toEqual([{ total: 0, clusters: [] }]));
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${current.token}`);
    expect(screen.getByRole("button", { name: "Menu quản trị" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Đăng nhập" })).not.toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Runbook/Docs" })).toHaveAttribute("aria-haspopup", "dialog");
    await user.click(screen.getByRole("link", { name: "Search log" }));
    expect(await screen.findByRole("heading", { name: "Search log" })).toBeVisible();
    expect(await screen.findByText("0 kết quả")).toBeVisible();
    await user.click(screen.getByRole("link", { name: "Dashboard" }));
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeVisible();
  });

  it("refetches dashboard clusters within 5 seconds of a new clustering heartbeat", async () => {
    vi.useFakeTimers();
    saveSession(session());
    let heartbeat = "2026-11-25T00:00:10Z";
    fetchMock.mockImplementation((url: string) => Promise.resolve(url.endsWith("/clustering/health")
      ? new Response(JSON.stringify({ status: "ok", reason: null, last_processed_at: heartbeat }))
      : new Response(JSON.stringify({ total: 0, clusters: [] }))));
    renderApp();
    const calls = (path: string) => fetchMock.mock.calls.filter(([url]) => new URL(url, "http://x").pathname.endsWith(path));
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(calls("/clusters")).toHaveLength(1);
    expect(calls("/clustering/health")).toHaveLength(1);
    expect(calls("/clustering/health")[0][1].headers).toBeUndefined();

    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(calls("/clustering/health")).toHaveLength(2);
    expect(calls("/clusters")).toHaveLength(1);

    heartbeat = "2026-11-25T00:01:10Z";
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(calls("/clusters")).toHaveLength(2);

    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(calls("/clusters")).toHaveLength(2);
  });

  it.each([["30s", 2], ["off", 1]])("refreshes the incident view with the dashboard auto-refresh choice %s", async (choice, expected) => {
    vi.useFakeTimers();
    saveSession(session());
    localStorage.setItem("lae-dashboard-auto-refresh", choice);
    let score = 4;
    fetchMock.mockImplementation(async (url: string) => {
      const path = new URL(url, "http://x").pathname;
      if (path.endsWith("/history")) return Response.json({ cluster_id: "c1", points: [] });
      if (path.endsWith("/clusters/c1")) return Response.json({
        cluster_id: "c1", signature: "timeout", status: "alerted", score, trace_ids: [], logs: [], logs_total: 250,
        first_seen: "2026-11-25T00:00:00Z", last_seen: "2026-11-25T00:01:00Z", incident: null,
      });
      return Response.json({ messages: [] });
    });
    renderApp("/clusters/c1");
    const calls = (path: string) => fetchMock.mock.calls.filter(([url]) => new URL(url, "http://x").pathname.endsWith(path));
    await act(async () => { await vi.dynamicImportSettled(); await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByText("4.00")).toBeVisible();
    expect(screen.getByText("Logs liên quan").nextElementSibling).toHaveTextContent("250");

    score = 9;
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(calls("/clusters/c1")).toHaveLength(expected);
    expect(calls("/clusters/c1/history")).toHaveLength(expected);
    expect(screen.getByText(choice === "off" ? "4.00" : "9.00")).toBeVisible();
  });

  it("keeps polling public system health when startup refresh returns 503", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation((url) => Promise.resolve(url.endsWith("/auth/refresh")
      ? new Response(null, { status: 503 })
      : new Response(JSON.stringify({ status: "ok" }))));
    const startup = restoreSession().catch(() => {});
    renderApp("/system-status");
    await act(async () => { await startup; await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByRole("heading", { name: "Trạng thái hệ thống" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Thông báo công việc" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Clustering Worker" })).toBeVisible();
    const polls = () => fetchMock.mock.calls.filter(([url]) => url.endsWith("/clustering/health"));
    expect(polls()).toHaveLength(1);
    expect(polls()[0][1].headers).toBeUndefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(polls()).toHaveLength(2);
  });

  it("shows the auth outage on a private route without fetching protected data", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await restoreSession().catch(() => {});
    renderApp("/clusters/c1");
    expect(screen.getByRole("alert")).toHaveTextContent("Chưa xác minh được phiên đăng nhập");
    expect(screen.getByRole("link", { name: "Trạng thái hệ thống" })).toHaveAttribute("href", "/system-status");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("clears the rejected session and all cached data on 401, redirects once, and does not retry", async () => {
    saveSession(session());
    cachePrivateState();
    fetchMock.mockImplementation(() => Promise.resolve(new Response("Unauthorized", { status: 401 })));
    renderApp("/search?trace_id=abc");

    expect(await screen.findByRole("heading", { name: "Đăng nhập quản trị" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(SESSION_EXPIRED_MESSAGE);
    expect(getSession()).toBeNull();
    expect(localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    expectEmptyCache();
    // Search, notifications and profile start together. None may retry a rejected token.
    expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname).sort())
      .toEqual(["/api/auth/profile", "/api/clusters/triage/notifications", "/api/search"]);
    expect(JSON.parse(screen.getByTestId("location").textContent!)).toEqual({ path: "/login", state: { from: "/search?trace_id=abc" } });
  });

  it("returns to login when automatic refresh is rejected at access expiry", async () => {
    vi.useFakeTimers();
    saveSession({ ...session(), token: "short-test-token", expires_at: new Date(Date.now() + 2_000).toISOString() });
    fetchMock.mockImplementation(async (url: string) => url.endsWith("/auth/refresh")
      ? new Response(null, { status: 401 }) : emptyApiResponse(url));
    renderApp("/search");
    cachePrivateState();
    expect(screen.getByRole("heading", { name: "Search log" })).toBeVisible();

    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });

    expect(screen.getByRole("heading", { name: "Đăng nhập quản trị" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(SESSION_EXPIRED_MESSAGE);
    expectEmptyCache();
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/auth/refresh"))).toHaveLength(1);
  });

  it("waits for refresh before fetching with an expired access token", async () => {
    vi.useFakeTimers();
    const current = session();
    saveSession(current);
    vi.setSystemTime(new Date(current.expires_at));

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
    renderApp();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });

    expect(screen.getByRole("heading", { name: "Đăng nhập quản trị" })).toBeVisible();
    expect(getSession()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("/auth/refresh");
  });

  it("logs out through the admin menu, aborts pending requests and clears query/mutation caches", async () => {
    saveSession(session());
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementation((url, options) => url.endsWith("/auth/logout")
      ? Promise.resolve(new Response(null, { status: 204 })) : new Promise((_resolve, reject) => {
      signal = options.signal;
      signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    }));
    renderApp();
    cachePrivateState();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Menu quản trị" }));
    expect(screen.getByText("Tài khoản admin")).toBeVisible();
    await user.click(screen.getByRole("menuitem", { name: "Đăng xuất" }));

    expect(await screen.findByRole("heading", { name: "Đăng nhập quản trị" })).toBeVisible();
    expect(getSession()).toBeNull();
    expect(localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    expectEmptyCache();
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByRole("button", { name: "Menu quản trị" })).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("handles a logout broadcast from another tab and clears private cache", async () => {
    const connections: { onmessage?: (event: { data: unknown }) => void }[] = [];
    vi.stubGlobal("BroadcastChannel", class {
      onmessage?: (event: { data: unknown }) => void;
      constructor() { connections.push(this); }
      close() {}
      postMessage() {}
    });
    saveSession(session());
    renderApp("/search");
    cachePrivateState();

    act(() => {
      connections[0].onmessage?.({ data: { type: "logout", session_id: "other-session" } });
    });
    expect(getSession()?.session_id).toBe("test-session");
    act(() => {
      connections[0].onmessage?.({ data: { type: "logout", session_id: "test-session" } });
    });

    expect(await screen.findByRole("heading", { name: "Đăng nhập quản trị" })).toBeVisible();
    expectEmptyCache();
  });

  it("keeps a valid logged-in admin out of /login without making a loop", async () => {
    saveSession(session());
    renderApp("/login", { from: "/search?trace_id=abc" });

    expect(await screen.findByRole("heading", { name: "Search log" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Đăng nhập quản trị" })).not.toBeInTheDocument();
  });

  it("shows a login link rather than the admin menu when anonymous", () => {
    render(<QueryClientProvider client={queryClient}><MemoryRouter><AdminMenu /></MemoryRouter></QueryClientProvider>);
    expect(screen.getByRole("link", { name: "Đăng nhập" })).toHaveAttribute("href", "/login");
    expect(screen.queryByRole("button", { name: "Menu quản trị" })).not.toBeInTheDocument();
  });
});
