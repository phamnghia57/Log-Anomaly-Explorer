import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SearchPage } from "./SearchPage";

const { search } = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock("@/lib/queries", () => ({
  useSearchLogs: search,
  useSearchAggregations: () => ({ data: undefined }),
}));
vi.mock("@/components/layout/AppShell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/SearchForm", () => ({
  SearchForm: ({ defaultValues, onSubmit }: { defaultValues: Record<string, string>; onSubmit: (v: object) => void }) => (
    <div><span data-testid="filters">{JSON.stringify(defaultValues)}</span>
      <button onClick={() => onSubmit({ service: "api", level: "ERROR", q: "timeout" })}>Search</button></div>
  ),
}));
vi.mock("@/components/LogTable", () => ({ LogTable: () => <div>Log table</div> }));
vi.mock("@/components/ExportLogs", () => ({ ExportLogs: () => null }));
vi.mock("@/components/SavedSearch", () => ({ SavedSearch: () => null }));

function Location() {
  const navigate = useNavigate();
  return <><span data-testid="location">{useLocation().search}</span><button onClick={() => navigate(-1)}>Back</button></>;
}

describe("search navigation", () => {
  beforeEach(() => {
    search.mockReset();
    search.mockReturnValue({ data: { total: 120, results: [] }, isFetching: false, isError: false });
  });

  it("restores filters from a link, pages through results, and resets page for a new search", () => {
    render(<MemoryRouter initialEntries={["/search?service=web&level=ERROR&q=failure"]}><SearchPage /><Location /></MemoryRouter>);
    expect(screen.getByTestId("filters")).toHaveTextContent('"service":"web"');
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ service: "web", limit: "50", offset: "0" }), true);
    fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ offset: "50" }), true);
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ service: "api", offset: "0" }), true);
    expect(screen.getByTestId("location")).toHaveTextContent("service=api");
    expect(screen.getByTestId("location")).toHaveTextContent("q=timeout");
  });

  it("ignores unsupported levels in shared links", () => {
    render(<MemoryRouter initialEntries={["/search?level=INVALID"]}><SearchPage /></MemoryRouter>);
    expect(search).toHaveBeenLastCalledWith(expect.not.objectContaining({ level: "INVALID" }), true);
  });

  it("restores the previous search on browser navigation", () => {
    render(<MemoryRouter initialEntries={["/search?service=web"]}><SearchPage /><Location /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ service: "web", offset: "0" }), true);
    expect(screen.getByTestId("filters")).toHaveTextContent('"service":"web"');
  });

  it("allows returning to the previous page when a later page fails", () => {
    search.mockImplementation((params: { offset: string }) => params.offset === "0"
      ? { data: { total: 120, results: [] }, isFetching: false, isError: false }
      : { data: undefined, isFetching: false, isError: true, error: new Error("failed") });
    render(<MemoryRouter initialEntries={["/search?searched=1"]}><SearchPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));
    expect(screen.getByRole("alert")).toHaveTextContent("failed");
    fireEvent.click(screen.getByRole("button", { name: "Quay lại trang trước" }));
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ offset: "0" }), true);
  });
});
