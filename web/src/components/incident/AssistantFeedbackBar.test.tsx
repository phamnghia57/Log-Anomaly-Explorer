import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssistantFeedbackRating } from "@/lib/api";
import { AssistantFeedbackBar, NEGATIVE_FEEDBACK_REASONS } from "./AssistantFeedbackBar";

function ControlledBar({
  content = "Nội dung câu trả lời",
  initialRating,
  onFeedback,
}: {
  content?: string;
  initialRating?: AssistantFeedbackRating;
  onFeedback: (rating: AssistantFeedbackRating, comment?: string) => void;
}) {
  const [rating, setRating] = useState<AssistantFeedbackRating | undefined>(initialRating);
  return (
    <AssistantFeedbackBar
      content={content}
      rating={rating}
      onFeedback={(nextRating, comment) => {
        setRating(nextRating);
        if (comment !== undefined) onFeedback(nextRating, comment);
        else onFeedback(nextRating);
      }}
    />
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AssistantFeedbackBar", () => {
  it("copies answer content and updates button aria-label", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(<ControlledBar content="Bằng chứng gốc" onFeedback={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Sao chép câu trả lời" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("Bằng chứng gốc");
      expect(screen.getByRole("button", { name: "Đã sao chép câu trả lời" })).toBeInTheDocument();
    });
  });

  it("opens quick reason picker on thumbs down and submits chosen reason", () => {
    const onFeedback = vi.fn();
    render(<ControlledBar onFeedback={onFeedback} />);

    fireEvent.click(screen.getByRole("button", { name: "Đánh giá chưa chính xác" }));
    expect(onFeedback).toHaveBeenCalledWith("down");
    expect(screen.getByLabelText("Góp ý cho câu trả lời")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: NEGATIVE_FEEDBACK_REASONS[1] }));
    expect(onFeedback).toHaveBeenCalledWith("down", "Thiếu bằng chứng log/trace");
    expect(screen.getByRole("status")).toHaveTextContent("Đã ghi nhận góp ý.");
  });

  it("submits trimmed custom comment", () => {
    const onFeedback = vi.fn();
    render(<ControlledBar onFeedback={onFeedback} />);

    fireEvent.click(screen.getByRole("button", { name: "Đánh giá chưa chính xác" }));
    const input = screen.getByLabelText("Góp ý cho câu trả lời");
    fireEvent.change(input, { target: { value: "  Cần chỉ rõ span lỗi  " } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi" }));

    expect(onFeedback).toHaveBeenCalledWith("down", "Cần chỉ rõ span lỗi");
    expect(screen.getByRole("status")).toHaveTextContent("Đã ghi nhận góp ý.");
  });

  it("hides reason bar when switching to thumbs up", () => {
    const onFeedback = vi.fn();
    render(<ControlledBar onFeedback={onFeedback} />);

    fireEvent.click(screen.getByRole("button", { name: "Đánh giá chưa chính xác" }));
    expect(screen.getByLabelText("Góp ý cho câu trả lời")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Đánh giá hữu ích" }));
    expect(onFeedback).toHaveBeenCalledWith("up");
    expect(screen.queryByLabelText("Góp ý cho câu trả lời")).not.toBeInTheDocument();
  });
});
