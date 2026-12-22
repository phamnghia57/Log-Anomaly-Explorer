import { useEffect, useRef, useState } from "react";
import { Check, Copy, ThumbsDown, ThumbsUp } from "lucide-react";
import type { AssistantFeedbackRating } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const NEGATIVE_FEEDBACK_REASONS = [
  "Sai nguyên nhân",
  "Thiếu bằng chứng log/trace",
  "Trả lời quá chung chung",
] as const;

export function AssistantFeedbackBar({
  content,
  rating,
  feedbackPending = false,
  onFeedback,
}: {
  content: string;
  rating?: AssistantFeedbackRating;
  feedbackPending?: boolean;
  onFeedback: (rating: AssistantFeedbackRating, comment?: string) => void | Promise<void>;
}) {
  const [copied, setCopied] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [commentSubmitted, setCommentSubmitted] = useState(false);
  const resetTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => {
    if (resetTimer.current !== undefined) window.clearTimeout(resetTimer.current);
  }, []);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      if (resetTimer.current !== undefined) window.clearTimeout(resetTimer.current);
      resetTimer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API can fail in restricted contexts.
    }
  }

  function submitReason(reason: string) {
    const trimmed = reason.trim();
    if (!trimmed) return;
    void onFeedback("down", trimmed);
    setCommentSubmitted(true);
    setReasonOpen(false);
    setComment("");
  }

  return (
    <div className="ml-1 inline-flex flex-col">
      <div className="flex items-center gap-0.5">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={`size-6 ${copied ? "text-primary" : "text-muted-foreground"}`}
          aria-label={copied ? "Đã sao chép câu trả lời" : "Sao chép câu trả lời"}
          title="Sao chép câu trả lời"
          onClick={() => void handleCopy()}
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={`size-6 ${rating === "up" ? "bg-primary/10 text-primary" : "text-muted-foreground"}`}
          aria-label="Đánh giá hữu ích"
          aria-pressed={rating === "up"}
          disabled={feedbackPending}
          onClick={() => {
            setReasonOpen(false);
            setCommentSubmitted(false);
            void onFeedback("up");
          }}
        >
          <ThumbsUp className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={`size-6 ${rating === "down" ? "bg-destructive/10 text-destructive" : "text-muted-foreground"}`}
          aria-label="Đánh giá chưa chính xác"
          aria-pressed={rating === "down"}
          disabled={feedbackPending}
          onClick={() => {
            setReasonOpen(true);
            setCommentSubmitted(false);
            void onFeedback("down");
          }}
        >
          <ThumbsDown className="size-3.5" />
        </Button>
      </div>
      {reasonOpen && rating === "down" && (
        <div className="mt-2 space-y-2 rounded-lg border bg-muted/40 p-2 text-xs text-foreground">
          <div className="flex flex-wrap gap-1.5">
            {NEGATIVE_FEEDBACK_REASONS.map((reason) => (
              <Button
                key={reason}
                type="button"
                variant="outline"
                size="sm"
                className="h-6 px-2 text-xs"
                disabled={feedbackPending}
                onClick={() => submitReason(reason)}
              >
                {reason}
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              maxLength={200}
              placeholder="Góp ý ngắn (tuỳ chọn)…"
              aria-label="Góp ý cho câu trả lời"
              className="h-7 text-xs"
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-7 px-2 text-xs"
              disabled={!comment.trim() || feedbackPending}
              onClick={() => submitReason(comment)}
            >
              Gửi
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              aria-label="Đóng góp ý"
              onClick={() => setReasonOpen(false)}
            >
              Đóng
            </Button>
          </div>
        </div>
      )}
      {commentSubmitted && rating === "down" && (
        <p role="status" className="mt-1 text-xs text-muted-foreground">Đã ghi nhận góp ý.</p>
      )}
    </div>
  );
}
