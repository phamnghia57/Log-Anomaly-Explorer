import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LogTable } from "./LogTable";
import type { StructuredLog } from "@/lib/api";

vi.mock("@tanstack/react-virtual", () => {
  const virtualizer = {
    getVirtualItems: () => [{ index: 0, start: 0 }],
    getTotalSize: () => 44,
    measureElement: () => {},
  };
  return { useVirtualizer: () => virtualizer, useWindowVirtualizer: () => virtualizer };
});

const log: StructuredLog = {
  timestamp: "2026-01-01T00:00:00Z", level: "ERROR", service: "demo",
  trace_id: "abc123", span_id: "def", message: "Example error", stack_trace: "stack details",
};

describe("LogTable keyboard access", () => {
  it.each(["Enter", " "])("opens details with %s", (key) => {
    render(<LogTable logs={[log]} />);
    const row = screen.getByText("Example error").closest("tr")!;
    expect(row).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(row, { key });
    expect(screen.getByRole("dialog")).toHaveTextContent("stack details");
  });

  it("does not open details when a nested trace button receives a key", () => {
    render(<LogTable logs={[log]} onTraceClick={vi.fn()} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "abc123" }), { key: "Enter" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
