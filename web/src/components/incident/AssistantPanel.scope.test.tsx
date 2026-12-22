import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "@/lib/api";
import type { IncidentEpisode } from "@/lib/api";
import { AssistantPanel } from "./AssistantPanel";

const episode: IncidentEpisode = {
  episode_id: "c1:1",
  episode: 1,
  status: "open",
  window_from: "2026-12-20T10:00:00Z",
  window_to: "2026-12-20T10:05:00Z",
};

function renderPanel(current: IncidentEpisode, selected?: IncidentEpisode, legacy = false) {
  vi.spyOn(api, "getAssistantConversation").mockResolvedValue({
    cluster_id: "c1",
    episode_id: legacy ? undefined : (selected ?? current).episode_id,
    messages: [],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AssistantPanel
        clusterId="c1"
        current={current}
        selected={selected}
        refreshMs={false}
        onSelect={vi.fn()}
        legacy={legacy}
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

describe("AssistantPanel scope hint", () => {
  it("shows the scope note in an active episode conversation", async () => {
    const client = renderPanel(episode);
    expect(
      await screen.findByText("AI chỉ hỗ trợ điều tra sự cố, log, trace và cách dùng Log Anomaly Explorer."),
    ).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Hỏi về nguyên nhân, cách sửa…")).toBeInTheDocument();
    client.clear();
  });

  it("hides the composer scope note for a read-only episode", async () => {
    const resolved: IncidentEpisode = { ...episode, status: "resolved" };
    const client = renderPanel(resolved);
    expect(await screen.findByText("Đợt này chưa có tin nhắn.")).toBeInTheDocument();
    expect(
      screen.queryByText("AI chỉ hỗ trợ điều tra sự cố, log, trace và cách dùng Log Anomaly Explorer."),
    ).not.toBeInTheDocument();
    client.clear();
  });
});
