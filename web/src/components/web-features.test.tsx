import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SavedSearch } from "./SavedSearch";
import { CopyValue } from "./CopyValue";
import { ExportLogs } from "./ExportLogs";
import type { StructuredLog } from "@/lib/api";

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe("web investigation tools", () => {
  it("saves and restores all search parameters", () => {
    const onLoad = vi.fn();
    const params = { service: "demo", trace_id: "abc", q: "error", level: "ERROR" as const, from: "2026-01-01T00:00" };
    render(<SavedSearch params={params} onLoad={onLoad} />);
    fireEvent.click(screen.getAllByRole("button")[0]);
    fireEvent.click(screen.getAllByRole("button")[1]);
    expect(onLoad).toHaveBeenCalledWith(params);
  });
  it("reports invalid stored filters without applying them", () => {
    localStorage.setItem("log-explorer:saved-search", "not-json");
    const onLoad = vi.fn(); render(<SavedSearch params={{}} onLoad={onLoad} />);
    fireEvent.click(screen.getAllByRole("button")[1]);
    expect(onLoad).not.toHaveBeenCalled(); expect(screen.getByRole("status")).not.toBeEmptyDOMElement();
  });
  it("copies the requested value", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<CopyValue value="trace-123" label="trace ID" />);
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("trace-123"));
    expect(screen.getByRole("status")).not.toBeEmptyDOMElement();
  });
  it("warns when export covers only loaded results", () => {
    const log = { timestamp: "2026-01-01", level: "ERROR", service: "demo", trace_id: "a", span_id: "b", message: "error" } as StructuredLog;
    render(<ExportLogs logs={[log]} total={5} />);
    expect(screen.getByText(/1.*5/)).toBeInTheDocument();
    expect(screen.getByRole("button")).toBeEnabled();
  });
});
