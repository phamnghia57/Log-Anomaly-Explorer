import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "@/lib/api";
import type { AssistantConversation, AssistantStreamEvent, IncidentEpisode } from "@/lib/api";
import { ApiError } from "@/lib/api-base";
import { AssistantPanel } from "./AssistantPanel";

const episode: IncidentEpisode = {
  episode_id: "c1:1",
  episode: 1,
  status: "open",
  window_from: "2026-12-20T10:00:00Z",
  window_to: "2026-12-20T10:05:00Z",
};

function renderPanel(current: IncidentEpisode) {
  vi.spyOn(api, "getAssistantConversation").mockResolvedValue({
    cluster_id: "c1",
    episode_id: current.episode_id,
    messages: [],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AssistantPanel
        clusterId="c1"
        current={current}
        selected={undefined}
        refreshMs={false}
        onSelect={vi.fn()}
        legacy={false}
        onLegacy={vi.fn()}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Mở AI Assistant" }));
  return client;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AssistantPanel quick wins", () => {
  it("shows quick prompts for active empty episode, hides them when resolved, and sends on click", async () => {
    const streamMock = vi.spyOn(api, "streamAssistantMessage").mockResolvedValue({
      cluster_id: "c1",
      episode_id: "c1:1",
      messages: [
        { role: "user", content: "Xu hướng anomaly score của đợt này đang tăng hay giảm?", created_at: "2026-12-20T10:01:00Z" },
      ],
    });
    const activeClient = renderPanel(episode);
    const chip = await screen.findByRole("button", {
      name: "Xu hướng anomaly score của đợt này đang tăng hay giảm?",
    });
    fireEvent.click(chip);
    await waitFor(() => {
      expect(streamMock).toHaveBeenCalledWith(
        "c1",
        "Xu hướng anomaly score của đợt này đang tăng hay giảm?",
        expect.any(Function),
        expect.any(AbortSignal),
        "c1:1",
      );
    });
    activeClient.clear();
  });

  it("hides quick prompts for read-only resolved episodes", async () => {
    const client = renderPanel({ ...episode, status: "resolved" });
    expect(await screen.findByText("Đợt này chưa có tin nhắn.")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Tóm tắt nguyên nhân gốc và bằng chứng chính của đợt lỗi này." }),
    ).not.toBeInTheDocument();
    client.clear();
  });

  it("shows all streaming tool steps with prior steps marked complete", async () => {
    let emitEvent: ((event: AssistantStreamEvent) => void) | undefined;
    let resolveTurn: ((conversation: AssistantConversation) => void) | undefined;
    vi.spyOn(api, "streamAssistantMessage").mockImplementation((_c, _q, onEvent) => {
      emitEvent = onEvent;
      return new Promise((resolve) => {
        resolveTurn = resolve;
      });
    });

    const client = renderPanel(episode);
    const chip = await screen.findByRole("button", {
      name: "Kiểm tra trace có lỗi hoặc chậm nhất trong đợt này.",
    });
    fireEvent.click(chip);

    await waitFor(() => expect(emitEvent).toBeDefined());
    act(() => {
      emitEvent!({ tool: "get_cluster_history" });
      emitEvent!({ tool: "get_trace" });
    });

    expect(screen.getByText("Đã xem xu hướng anomaly score")).toBeInTheDocument();
    expect(screen.getByText("Đang xem trace của đợt…")).toBeInTheDocument();

    act(() => {
      resolveTurn!({ cluster_id: "c1", episode_id: "c1:1", messages: [] });
    });
    client.clear();
  });

  it("shows retry button on non-conflict error and hides it on 409 conflict", async () => {
    const streamMock = vi.spyOn(api, "streamAssistantMessage")
      .mockRejectedValueOnce(new ApiError("Service unavailable", 503))
      .mockRejectedValueOnce(new ApiError("Conflict", 409));

    const client = renderPanel(episode);
    const input = await screen.findByPlaceholderText("Hỏi về nguyên nhân, cách sửa…");
    fireEvent.change(input, { target: { value: "Lỗi này là gì?" } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi câu hỏi" }));

    const retryButton = await screen.findByRole("button", { name: "Gửi lại" });
    expect(retryButton).toBeInTheDocument();

    fireEvent.click(retryButton);
    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(2));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Câu hỏi vẫn được giữ ở đợt này.");
    });
    expect(screen.queryByRole("button", { name: "Gửi lại" })).not.toBeInTheDocument();
    client.clear();
  });
});
