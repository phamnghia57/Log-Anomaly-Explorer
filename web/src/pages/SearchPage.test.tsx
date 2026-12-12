import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { searchLogs } from "@/lib/api";
import { SearchPage } from "./SearchPage";

vi.mock("@/lib/api", async (original) => ({
  ...await original<typeof import("@/lib/api")>(),
  searchLogs: vi.fn(),
  searchAggregations: vi.fn(async () => ({ histogram: [], levels: [{ key: "ERROR", count: 3 }], services: [] })),
}));
vi.mock("@/components/layout/AppShell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/SearchAggregationsChart", () => ({ SearchAggregationsChart: () => null }));

const search = vi.mocked(searchLogs);
const lastRequest = () => search.mock.lastCall![0];

function Navigation() {
  const navigate = useNavigate();
  return <><span data-testid="url">{useLocation().search}</span><button onClick={() => navigate(-1)}>Back</button></>;
}

function renderPage(url: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}><SearchPage /><Navigation /></MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe("search filters and pagination in the URL", () => {
  beforeEach(() => {
    search.mockReset();
    search.mockResolvedValue({ total: 250, results: [] });
  });

  it("restores filters and page from a link", async () => {
    renderPage("/search?service=web&level=ERROR&q=failure&page=3");
    expect(await screen.findByText("Trang 3 / 3")).toBeVisible();
    expect(lastRequest()).toEqual({ service: "web", level: "ERROR", q: "failure", limit: "100", offset: "200" });
    expect(screen.getByLabelText("Service")).toHaveValue("web");
    expect(screen.getByRole("button", { name: "Trang sau" })).toBeDisabled();
  });

  it("pages through results, keeps unsent form text, and restores the page with Back", async () => {
    const user = renderPage("/search?service=web");
    await user.type(await screen.findByLabelText("Từ khoá"), "draft");
    await user.click(await screen.findByRole("button", { name: "Trang sau" }));
    expect(await screen.findByText("Trang 2 / 3")).toBeVisible();
    expect(lastRequest()).toMatchObject({ service: "web", offset: "100" });
    expect(screen.getByTestId("url")).toHaveTextContent("?service=web&page=2");
    expect(screen.getByLabelText("Từ khoá")).toHaveValue("draft");
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText("Trang 1 / 3")).toBeVisible();
  });

  it("returns to the first page when a filter changes", async () => {
    const user = renderPage("/search?service=web&page=2");
    await user.click(await screen.findByRole("button", { name: "Lọc level ERROR" }));
    await waitFor(() => expect(lastRequest()).toMatchObject({ service: "web", level: "ERROR", offset: "0" }));
    expect(screen.getByTestId("url")).toHaveTextContent("?service=web&level=ERROR");
  });

  it("ignores an unsupported level and page in a link", async () => {
    renderPage("/search?level=INVALID&page=-4");
    await screen.findByText("250 kết quả");
    expect(lastRequest()).toEqual({ limit: "100", offset: "0" });
  });

  it("stops at the OpenSearch result window", async () => {
    search.mockResolvedValue({ total: 25_000, results: [] });
    renderPage("/search?page=999");
    expect(await screen.findByText("Trang 100 / 100")).toBeVisible();
    expect(lastRequest()).toMatchObject({ offset: "9900" });
    expect(screen.getByRole("button", { name: "Trang sau" })).toBeDisabled();
    expect(screen.getByText(/Chỉ xem được 10000 log mới nhất/)).toBeVisible();
  });
});
