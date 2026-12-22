import { useLayoutEffect, useRef } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";

export function AssistantComposer({
  value,
  disabled,
  onChange,
  onSend,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onSend: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [value]);

  return (
    <div className="shrink-0 space-y-1.5 border-t p-3">
      <div className="flex items-end gap-2">
        <textarea
          ref={textareaRef}
          rows={1}
          aria-label="Câu hỏi cho AI Assistant"
          className="min-h-9 max-h-32 w-full min-w-0 flex-1 resize-none overflow-y-auto rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              onSend();
            }
          }}
          placeholder="Hỏi về nguyên nhân, cách sửa…"
          disabled={disabled}
        />
        <Button
          size="sm"
          onClick={onSend}
          disabled={!value.trim() || disabled}
          aria-label="Gửi câu hỏi"
        >
          <Send className="h-4 w-4" />
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        <span>AI chỉ hỗ trợ điều tra sự cố, log, trace và cách dùng Log Anomaly Explorer.</span>
        <span className="hidden sm:inline"> · Shift+Enter để xuống dòng</span>
      </p>
    </div>
  );
}
