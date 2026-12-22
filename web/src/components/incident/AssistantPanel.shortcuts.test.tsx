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

function renderPanel(askRequest?: { id: number; prompt: string } | null) {
  vi.spyOn(api, "getAssistantConversation").mockResolvedValue({
    cluster_id: "c1",
    episode_id: episode.episode_id,
    messages: [],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={client}>
      <AssistantPanel
        clusterId="c1"
        current={episode}
        selected={undefined}
        refreshMs={false}
        onSelect={vi.fn()}
        legacy={false}
        onLegacy={vi.fn()}
        askRequest={askRequest}
      />
    </QueryClientProvider>,
  );
  return { client, ...result };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AssistantPanel shortcuts and askRequest", () => {
  it("toggles panel open and minimized with Alt+A", async () => {
    const { client } = renderPanel();

    expect(screen.queryByPlaceholderText("Hỏi về nguyên nhân, cách sửa…")).not.toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "a", altKey: true });
    const composer = await screen.findByPlaceholderText("Hỏi về nguyên nhân, cách sửa…");
    expect(composer.closest("section")).toHaveClass("flex");

    fireEvent.keyDown(document.body, { key: "a", altKey: true });
    expect(composer.closest("section")).toHaveClass("hidden");
    expect(screen.getByRole("button", { name: "Mở AI Assistant" })).toBeInTheDocument();
    client.clear();
  });

  it("minimizes on global Escape unless an open dialog is present", async () => {
    const { client } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Mở AI Assistant" }));
    const composer = await screen.findByPlaceholderText("Hỏi về nguyên nhân, cách sửa…");

    const openDialog = document.createElement("div");
    openDialog.setAttribute("role", "dialog");
    openDialog.setAttribute("data-state", "open");
    document.body.appendChild(openDialog);

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(composer.closest("section")).toHaveClass("flex");

    openDialog.remove();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(composer.closest("section")).toHaveClass("hidden");
    expect(screen.getByRole("button", { name: "Mở AI Assistant" })).toBeInTheDocument();
    client.clear();
  });

  it("opens panel and prefills composer when askRequest changes", async () => {
    const { client } = renderPanel({
      id: 1,
      prompt: 'Phân tích log ERROR của service "billing"',
    });

    const composer = await screen.findByPlaceholderText("Hỏi về nguyên nhân, cách sửa…");
    expect(composer).toBeVisible();
    expect(composer).toHaveValue('Phân tích log ERROR của service "billing"');
    client.clear();
  });
});
