import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { ClusterLogs } from "@/components/incident/ClusterLogs";
import * as api from "./api";
import { useCluster, useUpdateIncident } from "./queries";

// The browser tests cover the virtualized rows. Here we check which batch reaches the table.
vi.mock("@/components/LogTable", () => ({
  LogTable: ({ logs }: { logs: api.StructuredLog[] }) => <div>{logs[0]?.message}</div>,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const logIds = Array.from({ length: 101 }, (_, i) => String(i));
const first: api.ClusterRecord = {
  cluster_id: "c1", status: "anomalous", score: 5, trace_ids: [],
  first_seen: "2026-01-01T01:00:00Z", last_seen: "2026-01-01T01:01:00Z",
  logs_total: logIds.length, log_ids: logIds,
};

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

it("fetches only the requested log batch and updates the incident in every cached batch", async () => {
  const get = vi.spyOn(api, "getCluster").mockResolvedValue(first);
  const incident: api.IncidentEpisode = {
    episode_id: "c1:1", status: "acknowledged", window_from: first.first_seen, window_to: first.last_seen,
  };
  vi.spyOn(api, "updateIncident").mockResolvedValue(incident);
  const { result, rerender } = renderHook((offset: number) => ({
    cluster: useCluster("c1", { logsOffset: offset }), update: useUpdateIncident("c1"),
  }), { wrapper: setup(), initialProps: 0 });

  await waitFor(() => expect(result.current.cluster.isSuccess).toBe(true));
  rerender(100);
  await waitFor(() => expect(result.current.cluster.isSuccess).toBe(true));
  await act(async () => {
    await result.current.update.mutateAsync({ episode_id: "c1:1", action: "acknowledge" });
  });
  await waitFor(() => expect(result.current.cluster.data?.incident).toEqual(incident));
  rerender(0);
  expect(result.current.cluster.data?.incident).toEqual(incident);
  expect(get.mock.calls.map((call) => call[1])).toEqual([
    { logsLimit: 100, logsOffset: 0 }, { logsLimit: 100, logsOffset: 100 },
  ]);
});

it("hides a stale batch even when the log count stays the same and recovers on reload", async () => {
  const changed = { ...first, log_ids: ["new", ...logIds.slice(1)] };
  const log = { level: "ERROR" as const, timestamp: first.last_seen, service: "demo", trace_id: "", span_id: "" };
  const get = vi.spyOn(api, "getCluster")
    .mockResolvedValueOnce({ ...first, logs: [{ ...log, message: "Old log" }] })
    .mockResolvedValueOnce({ ...changed, logs: [{ ...log, message: "Updated log" }] });
  const view = (cluster: api.ClusterRecord) => (
    <MemoryRouter><ClusterLogs cluster={cluster} refreshMs={false} /></MemoryRouter>
  );
  const { rerender } = render(view(first), { wrapper: setup() });
  for (const page of [5, 7, 9, 11]) {
    fireEvent.click(screen.getByRole("button", { name: "Trang " + page }));
  }
  expect(await screen.findByText("Old log")).toBeVisible();
  rerender(view(changed));
  expect(screen.queryByText("Old log")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent("Danh sách log đã thay đổi");
  fireEvent.click(screen.getByRole("button", { name: "Tải lại danh sách" }));
  expect(await screen.findByText("Updated log")).toBeVisible();
  expect(get).toHaveBeenCalledTimes(2);
});
