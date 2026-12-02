import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SavedSearch } from "./SavedSearch";
import { CopyValue } from "./CopyValue";
import { ExportLogs } from "./ExportLogs";
import { ClusterGrid } from "./dashboard/ClusterGrid";
import type { ClusterRecord, StructuredLog } from "@/lib/api";

vi.mock("./dashboard/ClusterCard", () => ({ ClusterCard: ({ cluster }: { cluster: ClusterRecord }) => <div data-testid="cluster">{cluster.cluster_id}</div> }));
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
  it("sorts clusters by score, most recent, and log count", () => {
    const clusters = [
      { cluster_id: "a", score: 10, last_seen: "2026-01-01", logs_total: 1 },
      { cluster_id: "b", score: 1, last_seen: "2026-03-01", logs_total: 2 },
      { cluster_id: "c", score: 2, last_seen: "2026-02-01", logs_total: 9 },
    ] as ClusterRecord[];
    render(<ClusterGrid clusters={clusters} />);
    const ids = () => screen.getAllByTestId("cluster").map((el) => el.textContent);
    expect(ids()).toEqual(["a", "c", "b"]);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "recent" } }); expect(ids()).toEqual(["b", "c", "a"]);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "logs" } }); expect(ids()).toEqual(["c", "b", "a"]);
  });
});
