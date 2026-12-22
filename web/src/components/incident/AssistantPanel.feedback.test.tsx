import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "@/lib/api";
import type { AssistantConversation, AssistantStreamEvent, IncidentEpisode } from "@/lib/api";
import { AssistantPanel } from "./AssistantPanel";

const episode: IncidentEpisode = {
  episode_id: "c1:1",
  episode: 1,
  status: "open",
  window_from: "2026-12-20T10:00:00Z",
  window_to: "2026-12-20T10:05:00Z",
};

function renderPanel(messages: AssistantConversation["messages"]) {
  vi.spyOn(api, "getAssistantConversation").mockResolvedValue({
    cluster_id: "c1",
    episode_id: episode.episode_id,
    messages,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AssistantPanel
        clusterId="c1"
        current={episode}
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

describe("AssistantPanel feedback", () => {
  it("renders feedback buttons only on saved assistant messages", async () => {
    const client = renderPanel([
      { role: "user", content: "Nguyên nhân lỗi là gì?", created_at: "2026-12-20T10:01:00Z" },
      { role: "assistant", content: "Do downstream timeout.", created_at: "2026-12-20T10:01:05Z" },
    ]);

    expect(await screen.findByText("Do downstream timeout.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Đánh giá hữu ích" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Đánh giá chưa chính xác" })).toHaveLength(1);
    client.clear();
  });

  it("submits thumbs up and switches to thumbs down with aria-pressed state", async () => {
    const feedbackMock = vi.spyOn(api, "submitAssistantFeedback")
      .mockResolvedValueOnce({ recorded: true, langfuse_sent: true, rating: "up" })
      .mockResolvedValueOnce({ recorded: true, langfuse_sent: true, rating: "down" });

    const client = renderPanel([
      { role: "user", content: "Nguyên nhân lỗi?", created_at: "2026-12-20T10:01:00Z" },
      { role: "assistant", content: "Timeout khi gọi DB.", created_at: "2026-12-20T10:01:05Z" },
    ]);

    const upButton = await screen.findByRole("button", { name: "Đánh giá hữu ích" });
    const downButton = screen.getByRole("button", { name: "Đánh giá chưa chính xác" });

    fireEvent.click(upButton);
    await waitFor(() => {
      expect(feedbackMock).toHaveBeenCalledWith("c1", { message_index: 1, rating: "up" }, "c1:1");
      expect(upButton).toHaveAttribute("aria-pressed", "true");
    });

    fireEvent.click(downButton);
    await waitFor(() => {
      expect(feedbackMock).toHaveBeenCalledWith("c1", { message_index: 1, rating: "down" }, "c1:1");
      expect(downButton).toHaveAttribute("aria-pressed", "true");
      expect(upButton).toHaveAttribute("aria-pressed", "false");
    });
    client.clear();
  });

  it("hides feedback buttons while streaming an assistant reply", async () => {
    let emitEvent: ((event: AssistantStreamEvent) => void) | undefined;
    let resolveTurn: ((conversation: AssistantConversation) => void) | undefined;
    vi.spyOn(api, "streamAssistantMessage").mockImplementation((_c, _q, onEvent) => {
      emitEvent = onEvent;
      return new Promise((resolve) => {
        resolveTurn = resolve;
      });
    });

    const client = renderPanel([]);
    const input = await screen.findByPlaceholderText("Hỏi về nguyên nhân, cách sửa…");
    fireEvent.change(input, { target: { value: "Giải thích lỗi" } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi câu hỏi" }));

    await waitFor(() => expect(emitEvent).toBeDefined());
    act(() => {
      emitEvent!({ delta: "Đang phân tích log..." });
    });

    expect(screen.getByText("Đang phân tích log...")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Đánh giá hữu ích" })).not.toBeInTheDocument();

    act(() => {
      resolveTurn!({ cluster_id: "c1", episode_id: "c1:1", messages: [] });
    });
    client.clear();
  });
});
