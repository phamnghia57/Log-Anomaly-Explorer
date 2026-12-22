import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StructuredLog } from "@/lib/api";
import { LogDetailDialog } from "./LogDetailDialog";

const sampleLog: StructuredLog = {
  timestamp: "2026-12-22T03:00:00Z",
  level: "ERROR",
  service: "checkout",
  trace_id: "0123456789abcdef0123456789abcdef",
  span_id: "0123456789abcdef",
  message: "Payment gateway timeout",
};

describe("LogDetailDialog", () => {
  it("renders 'Hỏi AI về log này' when onAskAssistant is provided and closes dialog on click", () => {
    const onAskAssistant = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <LogDetailDialog
        log={sampleLog}
        open={true}
        onOpenChange={onOpenChange}
        onAskAssistant={onAskAssistant}
      />,
    );

    const askButton = screen.getByRole("button", { name: "Hỏi AI về log này" });
    fireEvent.click(askButton);

    expect(onAskAssistant).toHaveBeenCalledWith(sampleLog);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("hides 'Hỏi AI về log này' when onAskAssistant is omitted", () => {
    render(<LogDetailDialog log={sampleLog} open={true} onOpenChange={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Hỏi AI về log này" })).not.toBeInTheDocument();
  });
});
