import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "@/lib/api";
import type { AssistantConversation, IncidentEpisode } from "@/lib/api";
import { AssistantPanel } from "./AssistantPanel";

const episode: IncidentEpisode = {
  episode_id: "c1:1",
  episode: 1,
  status: "open",
  window_from: "2026-12-20T10:00:00Z",
  window_to: "2026-12-20T10:05:00Z",
};

function renderPanel(messages: AssistantConversation["messages"] = []) {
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

describe("AssistantPanel UX refinements", () => {
  it("toggles expanded width class and aria-pressed state", async () => {
    const client = renderPanel();
    const expandButton = await screen.findByRole("button", { name: "Mở rộng khung AI Assistant" });
    const region = expandButton.closest("section")!;

    expect(expandButton).toHaveAttribute("aria-pressed", "false");
    expect(region.className).toContain("w-[min(30rem,calc(100vw-1rem))]");

    fireEvent.click(expandButton);
    const collapseButton = screen.getByRole("button", { name: "Thu gọn khung AI Assistant" });
    expect(collapseButton).toHaveAttribute("aria-pressed", "true");
    expect(region.className).toContain("w-[min(48rem,calc(100vw-2rem))]");
    client.clear();
  });

  it("does not send on Shift+Enter and sends on plain Enter", async () => {
    const streamMock = vi.spyOn(api, "streamAssistantMessage").mockResolvedValue({
      cluster_id: "c1",
      episode_id: "c1:1",
      messages: [],
    });

    const client = renderPanel();
    const composer = await screen.findByPlaceholderText("Hỏi về nguyên nhân, cách sửa…");
    expect(composer.tagName).toBe("TEXTAREA");

    fireEvent.change(composer, { target: { value: "Dòng 1" } });
    fireEvent.keyDown(composer, { key: "Enter", shiftKey: true });
    expect(streamMock).not.toHaveBeenCalled();

    fireEvent.keyDown(composer, { key: "Enter", shiftKey: false });
    await waitFor(() => {
      expect(streamMock).toHaveBeenCalledWith(
        "c1",
        "Dòng 1",
        expect.any(Function),
        expect.any(AbortSignal),
        "c1:1",
      );
    });
    client.clear();
  });

  it("submits quick negative feedback reason with comment", async () => {
    const feedbackMock = vi.spyOn(api, "submitAssistantFeedback")
      .mockResolvedValue({ recorded: true, langfuse_sent: true, rating: "down" });

    const client = renderPanel([
      { role: "user", content: "Nguyên nhân lỗi?", created_at: "2026-12-20T10:01:00Z" },
      { role: "assistant", content: "Có thể do mạng chậm.", created_at: "2026-12-20T10:01:05Z" },
    ]);

    const downButton = await screen.findByRole("button", { name: "Đánh giá chưa chính xác" });
    fireEvent.click(downButton);
    await waitFor(() => {
      expect(feedbackMock).toHaveBeenCalledWith("c1", { message_index: 1, rating: "down" }, "c1:1");
    });

    fireEvent.click(screen.getByRole("button", { name: "Sai nguyên nhân" }));
    await waitFor(() => {
      expect(feedbackMock).toHaveBeenLastCalledWith(
        "c1",
        { message_index: 1, rating: "down", comment: "Sai nguyên nhân" },
        "c1:1",
      );
    });
    client.clear();
  });
});
