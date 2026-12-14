import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import * as api from "./api";
import { useCluster, useUpdateIncident } from "./queries";

afterEach(() => vi.restoreAllMocks());

it("fetches only the next log page and updates the incident in every cached page", async () => {
  const get = vi.spyOn(api, "getCluster").mockImplementation(async (_id, params) => ({
    cluster_id: "c1", logs_total: 5, logs: [{ message: String(params?.logsOffset) }],
  }) as unknown as api.ClusterRecord);
  const incident = { status: "acknowledged" };
  const action: api.IncidentAction = { episode_id: "c1:1", action: "acknowledge" };
  vi.spyOn(api, "updateIncident").mockResolvedValue(incident as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => ({ cluster: useCluster("c1", 2, 4), update: useUpdateIncident("c1") }), { wrapper });
  await waitFor(() => expect(result.current.cluster.data?.pages).toHaveLength(1));
  await act(async () => { await result.current.cluster.fetchNextPage(); });
  await waitFor(() => expect(result.current.cluster.data?.pages).toHaveLength(2));
  expect(get.mock.calls.map((call) => call[1])).toEqual([
    { logsLimit: 2, logsOffset: 0 }, { logsLimit: 2, logsOffset: 2 },
  ]);
  expect(result.current.cluster.hasNextPage).toBe(false);
  await act(async () => { await result.current.update.mutateAsync(action); });
  await waitFor(() => expect(result.current.cluster.data?.pages.map((page) => page.incident)).toEqual([incident, incident]));
  client.clear();
});

it("rejects a later page when clustering changed the log list", async () => {
  vi.spyOn(api, "getCluster").mockImplementation(async (_id, params) => ({
    cluster_id: "c1", logs_total: 3, log_ids: params?.logsOffset ? ["new", "a", "b"] : ["a", "b", "c"], logs: [],
  }) as unknown as api.ClusterRecord);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useCluster("c1", 2, 4), { wrapper });
  await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
  let pageResult: Awaited<ReturnType<typeof result.current.fetchNextPage>> | undefined;
  await act(async () => { pageResult = await result.current.fetchNextPage(); });
  expect(pageResult?.isFetchNextPageError).toBe(true);
  expect(result.current.data?.pages).toHaveLength(1);
  client.clear();
});
