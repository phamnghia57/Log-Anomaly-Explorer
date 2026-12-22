import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { type PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { streamAssistantMessage, type AssistantConversation, type AssistantStreamEvent } from "@/lib/api";
import { ApiError } from "@/lib/api-base";
import { assistantConversationKey } from "@/lib/queries";
import { useAssistantThreads } from "./use-assistant-threads";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  streamAssistantMessage: vi.fn(),
}));

describe("Assistant episode sessions", () => {
  const requests = new Map<string, {
    onEvent: (event: AssistantStreamEvent) => void;
    signal: AbortSignal;
    resolve: (conversation: AssistantConversation) => void;
    reject: (error: Error) => void;
  }>();

  beforeEach(() => {
    requests.clear();
    vi.mocked(streamAssistantMessage).mockImplementation((_cluster, _question, onEvent, signal, episode) =>
      new Promise((resolve, reject) => requests.set(episode!, { signal: signal!, onEvent, resolve, reject })),
    );
  });
  afterEach(() => vi.clearAllMocks());

  function setup() {
    const client = new QueryClient();
    function Wrapper({ children }: PropsWithChildren) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    }
    return { client, ...renderHook(() => useAssistantThreads("c1"), { wrapper: Wrapper }) };
  }

  it("keeps a late stream in its original episode without changing the other draft", async () => {
    const { client, result } = setup();
    act(() => {
      result.current.setDraft("c1:2", "other draft");
      void result.current.send("c1:1", "first");
    });
    const first = requests.get("c1:1")!;
    act(() => first.onEvent({ delta: "partial" }));
    expect(result.current.get("c1:1").turn?.text).toBe("partial");
    const saved = { cluster_id: "c1", episode_id: "c1:1", messages: [] };
    await act(async () => first.resolve(saved));
    expect(client.getQueryData(assistantConversationKey("c1", "c1:1"))).toEqual(saved);
    expect(client.getQueryData(assistantConversationKey("c1", "c1:2"))).toBeUndefined();
    expect(client.getQueryData(assistantConversationKey("c1"))).toBeUndefined();
    expect(result.current.get("c1:2")).toEqual({ draft: "other draft" });
  });

  it("stops only the selected request and ignores its late completion", async () => {
    const { client, result, unmount } = setup();
    act(() => {
      void result.current.send("c1:1", "first");
      void result.current.send("c1:2", "second");
    });
    const first = requests.get("c1:1")!;
    const second = requests.get("c1:2")!;
    act(() => result.current.stop("c1:1"));
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);
    expect(result.current.get("c1:1")).toEqual({ draft: "first" });
    await act(async () => first.resolve({ cluster_id: "c1", episode_id: "c1:1", messages: [] }));
    expect(client.getQueryData(assistantConversationKey("c1", "c1:1"))).toBeUndefined();
    unmount();
    expect(second.signal.aborted).toBe(true);
  });

  it("preserves the question and refreshes the episode on a conflict", async () => {
    const { client, result } = setup();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    act(() => { void result.current.send("c1:1", "unsent question"); });
    await act(async () => requests.get("c1:1")!.reject(new ApiError("closed", 409)));
    expect(result.current.get("c1:1").draft).toBe("unsent question");
    expect(result.current.get("c1:1").error).toMatchObject({ status: 409 });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["cluster", "c1"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["incident-episodes", "c1"] });
  });

  it("records multiple tool events in order during a streaming turn", async () => {
    const { result } = setup();
    act(() => { void result.current.send("c1:1", "investigate"); });
    const req = requests.get("c1:1")!;
    act(() => {
      req.onEvent({ tool: "get_cluster_history" });
      req.onEvent({ tool: "get_trace" });
      req.onEvent({ delta: "Đã kiểm tra xong." });
    });
    expect(result.current.get("c1:1").turn?.tools).toEqual(["get_cluster_history", "get_trace"]);
    expect(result.current.get("c1:1").turn?.text).toBe("Đã kiểm tra xong.");
  });
});
