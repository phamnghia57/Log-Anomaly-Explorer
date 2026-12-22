import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "@/lib/api";
import { AssistantAnswer, ReferenceChip } from "./AssistantAnswer";

const TRACE_ID = "0123456789abcdef0123456789abcdef";
const SPAN_ID = "0123456789abcdef";
const FILE_PATH = "/app/demo-app/src/main.py";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AssistantAnswer ReferenceChip trace actions", () => {
  it("shows copy, search logs, and Jaeger links for a 32-hex trace_id", async () => {
    vi.spyOn(api, "getJaegerTraceUrl").mockReturnValue(`https://jaeger.example/trace/${TRACE_ID}`);

    render(
      <MemoryRouter>
        <AssistantAnswer content={`Xem trace_id=${TRACE_ID}`} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTitle(TRACE_ID));
    const dialog = await screen.findByRole("dialog", { name: "ID" });

    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sao chép ID" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Tìm log theo trace" })).toHaveAttribute(
      "href",
      `/search?trace_id=${TRACE_ID}`,
    );
    expect(screen.getByRole("link", { name: "Mở trên Jaeger" })).toHaveAttribute(
      "href",
      `https://jaeger.example/trace/${TRACE_ID}`,
    );
  });

  it("omits Jaeger link when getJaegerTraceUrl returns null", async () => {
    vi.spyOn(api, "getJaegerTraceUrl").mockReturnValue(null);

    render(
      <MemoryRouter>
        <AssistantAnswer content={`Xem trace_id=${TRACE_ID}`} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTitle(TRACE_ID));
    await screen.findByRole("dialog", { name: "ID" });

    expect(screen.getByRole("link", { name: "Tìm log theo trace" })).toHaveAttribute(
      "href",
      `/search?trace_id=${TRACE_ID}`,
    );
    expect(screen.queryByRole("link", { name: "Mở trên Jaeger" })).not.toBeInTheDocument();
  });

  it("does not render trace action links for span ID, episode ID, or file path", async () => {
    vi.spyOn(api, "getJaegerTraceUrl").mockReturnValue("https://jaeger.example/trace/unused");

    render(
      <MemoryRouter>
        <AssistantAnswer content={`span=${SPAN_ID} file=${FILE_PATH}`} />
        <ReferenceChip value="c1:1" label="ID đợt" />
      </MemoryRouter>,
    );

    for (const [triggerTitle, dialogLabel] of [
      [SPAN_ID, "ID"],
      [FILE_PATH, "đường dẫn"],
      ["c1:1", "ID đợt"],
    ] as const) {
      fireEvent.click(screen.getByTitle(triggerTitle));
      await screen.findByRole("dialog", { name: dialogLabel });
      expect(screen.queryByRole("link", { name: "Tìm log theo trace" })).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Mở trên Jaeger" })).not.toBeInTheDocument();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    }
  });
});
