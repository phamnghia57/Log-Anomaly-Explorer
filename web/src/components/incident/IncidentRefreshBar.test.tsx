import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IncidentRefreshBar } from "./IncidentRefreshBar";

describe("IncidentRefreshBar", () => {
  it("hides timestamp when updatedAt is 0", () => {
    render(<IncidentRefreshBar updatedAt={0} isFetching={false} onRefresh={vi.fn()} />);

    expect(screen.queryByText(/Cập nhật lúc/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Làm mới dữ liệu cụm" })).toBeEnabled();
  });

  it("shows formatted timestamp and invokes onRefresh on click", () => {
    const onRefresh = vi.fn();
    const updatedAt = Date.parse("2026-12-20T10:05:00Z");

    render(<IncidentRefreshBar updatedAt={updatedAt} isFetching={false} onRefresh={onRefresh} />);

    expect(screen.getByText(/Cập nhật lúc/)).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Làm mới dữ liệu cụm" });
    fireEvent.click(button);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("disables button and spins icon while fetching", () => {
    render(<IncidentRefreshBar updatedAt={Date.now()} isFetching={true} onRefresh={vi.fn()} />);

    const button = screen.getByRole("button", { name: "Làm mới dữ liệu cụm" });
    expect(button).toBeDisabled();
    expect(button.querySelector("svg")?.getAttribute("class")).toContain("animate-spin");
  });
});
