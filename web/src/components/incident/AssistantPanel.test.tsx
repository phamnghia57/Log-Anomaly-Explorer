import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { clearSession, saveSession } from "@/lib/auth";
import { AssistantPanel } from "./AssistantPanel";

it("restores the question after an empty model response and lets the user resend it", async ({ onTestFinished }) => {
  const scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  onTestFinished(() => {
    if (scrollIntoView) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scrollIntoView);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    clearSession();
    vi.unstubAllGlobals();
  });

  const message = "Lỗi này do đâu?";
  const error = "Mô hình chưa tạo được nội dung trả lời.";
  const answer = "Dịch vụ phụ thuộc không phản hồi.";
  const conversation = { cluster_id: "c1", messages: [] };
  const saved = {
    ...conversation,
    messages: [
      { role: "user", content: message, created_at: "2026-10-29T00:00:00Z" },
      { role: "assistant", content: answer, created_at: "2026-10-29T00:00:01Z" },
    ],
  };
  const streamHeaders = { "Content-Type": "text/event-stream" };
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json(conversation))
    .mockResolvedValueOnce(new Response(`data: ${JSON.stringify({ error })}\n\n`, { headers: streamHeaders }))
    .mockResolvedValueOnce(new Response(`data: ${JSON.stringify({ conversation: saved })}\n\n`, { headers: streamHeaders }));
  vi.stubGlobal("fetch", fetchMock);
  saveSession({ token: "test-token", session_id: "test-session", expires_at: new Date(Date.now() + 3_600_000).toISOString() });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = userEvent.setup();
  render(<QueryClientProvider client={queryClient}><AssistantPanel clusterId="c1" /></QueryClientProvider>);
  await screen.findByText(/Hỏi AI Assistant về nguyên nhân/);

  const input = screen.getByRole("textbox");
  const send = screen.getByRole("button", { name: "Gửi câu hỏi" });
  await user.type(input, message);
  await user.click(send);

  expect(await screen.findByRole("alert")).toHaveTextContent(error);
  await waitFor(() => expect(input).toHaveValue(message));
  expect(queryClient.getQueryData(["assistant-conversation", "c1"])).toEqual(conversation);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(send).toBeEnabled();

  await user.click(send);
  expect(await screen.findByText(answer)).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(input).toHaveValue("");
  expect(fetchMock.mock.calls[2][1]).toMatchObject({ method: "POST", body: JSON.stringify({ message }) });
});
