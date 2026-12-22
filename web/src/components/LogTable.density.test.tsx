import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StructuredLog } from "@/lib/api";
import { LOG_TABLE_DENSITY_STORAGE_KEY } from "./log-table-density";
import { LogTable } from "./LogTable";

vi.mock("@tanstack/react-virtual", () => {
  const virtualizer = {
    getVirtualItems: () => [{ index: 0, start: 0 }],
    getTotalSize: () => 44,
    measureElement: () => {},
  };
  return { useVirtualizer: () => virtualizer, useWindowVirtualizer: () => virtualizer };
});

const log: StructuredLog = {
  timestamp: "2026-01-01T00:00:00Z",
  level: "ERROR",
  service: "demo",
  trace_id: "abc123",
  span_id: "def",
  message: "Density test error",
};

afterEach(() => {
  localStorage.clear();
});

describe("LogTable density toggle", () => {
  it("defaults to comfortable, toggles to compact, persists, and restores", () => {
    const { unmount } = render(<LogTable logs={[log]} />);

    const compactButton = screen.getByRole("button", { name: "Mật độ gọn" });
    const comfortableButton = screen.getByRole("button", { name: "Mật độ thoải mái" });
    expect(comfortableButton).toHaveAttribute("aria-pressed", "true");
    expect(compactButton).toHaveAttribute("aria-pressed", "false");

    const cell = screen.getByText("Density test error").closest("td")!;
    expect(cell.className).not.toContain("py-1");

    fireEvent.click(compactButton);
    expect(compactButton).toHaveAttribute("aria-pressed", "true");
    expect(comfortableButton).toHaveAttribute("aria-pressed", "false");
    expect(cell.className).toContain("py-1");
    expect(localStorage.getItem(LOG_TABLE_DENSITY_STORAGE_KEY)).toBe("compact");

    unmount();

    render(<LogTable logs={[log]} />);
    expect(screen.getByRole("button", { name: "Mật độ gọn" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Density test error").closest("td")!.className).toContain("py-1");
  });
});
