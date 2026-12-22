import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bot, History, Loader2, Maximize2, Minimize2, Minus, Search, Square } from "lucide-react";
import { useGlobalShortcuts } from "@/hooks/use-global-shortcuts";
import {
  submitAssistantFeedback,
  type AssistantFeedbackRating,
  type AssistantMessage,
  type IncidentEpisode,
} from "@/lib/api";
import { ApiError } from "@/lib/api-base";
import { formatDateTime } from "@/lib/format";
import { useAssistantConversation } from "@/lib/queries";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AssistantAnswer, ReferenceChip } from "./AssistantAnswer";
import { AssistantComposer } from "./AssistantComposer";
import { AssistantFeedbackBar } from "./AssistantFeedbackBar";
import { useAssistantThreads } from "./use-assistant-threads";
import { EpisodePicker, type EpisodePickerProps } from "./IncidentEpisodes";

const TOOL_LABELS: Record<string, string> = {
  get_cluster_history: "Đang xem xu hướng anomaly score…",
  search_related_logs: "Đang tìm log liên quan…",
  list_active_clusters: "Đang kiểm tra các cụm khác đang bất thường…",
  get_trace: "Đang xem trace của đợt…",
};
const QUICK_PROMPTS = [
  "Tóm tắt nguyên nhân gốc và bằng chứng chính của đợt lỗi này.",
  "Kiểm tra trace có lỗi hoặc chậm nhất trong đợt này.",
  "Xu hướng anomaly score của đợt này đang tăng hay giảm?",
  "Đề xuất các bước kiểm tra và xử lý tiếp theo.",
] as const;
const FOLLOW_DISTANCE = 80;

function MessageBubble({ message, episode, isStreaming = false, rating, feedbackPending = false, onFeedback }: {
  message: AssistantMessage;
  episode?: IncidentEpisode;
  isStreaming?: boolean;
  rating?: AssistantFeedbackRating;
  feedbackPending?: boolean;
  onFeedback?: (rating: AssistantFeedbackRating, comment?: string) => void;
}) {
  if (message.role === "tool") {
    const label = TOOL_LABELS[message.name ?? ""] ?? "Đang tra cứu…";
    return (
      <div className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
        <Search className="size-3 shrink-0" />
        {isStreaming ? label : label.replace(/^Đang /, "Đã ").replace(/…$/, "")}
      </div>
    );
  }
  if (!message.content) return null;

  const isUser = message.role === "user";
  const author = message.author;
  const createdAt = message.created_at;
  return (
    <div className={isUser ? "ml-auto w-fit max-w-[90%]" : "min-w-0"}>
      <div className={`mb-1 text-xs font-medium wrap-anywhere ${isUser ? "text-right" : "text-primary"}`}>
        {!isUser ? "AI Assistant" : author?.username ? (
          <><bdi>{author.display_name || author.username}</bdi>
            {author.display_name && author.display_name !== author.username && (
              <span className="font-normal text-muted-foreground"> (@<bdi>{author.username}</bdi>)</span>
            )}
          </>
        ) : isStreaming ? "Bạn" : "Không rõ người gửi"}
      </div>
      <div className={`text-sm leading-relaxed wrap-anywhere ${
        isUser ? "rounded-2xl rounded-br-sm bg-primary px-3 py-2 whitespace-pre-wrap text-primary-foreground" : ""
      }`}>
        {isUser ? message.content : <AssistantAnswer content={message.content} episode={episode} />}
      </div>
      {!isStreaming && (
        <div className={`mt-1 flex flex-wrap items-start gap-1.5 text-xs text-muted-foreground tabular-nums ${isUser ? "justify-end" : ""}`}>
          <p className="leading-6">
            {createdAt && Number.isFinite(Date.parse(createdAt))
              ? <time dateTime={createdAt}>{formatDateTime(createdAt)}</time> : "Không rõ thời điểm"}
          </p>
          {!isUser && onFeedback && (
            <AssistantFeedbackBar
              content={message.content}
              rating={rating}
              feedbackPending={feedbackPending}
              onFeedback={onFeedback}
            />
          )}
        </div>
      )}
    </div>
  );
}

function EpisodeWindow({ episode }: { episode: IncidentEpisode }) {
  const start = formatDateTime(episode.window_from);
  const end = formatDateTime(episode.window_to);
  return (
    <p className="text-xs text-muted-foreground tabular-nums">
      <time dateTime={episode.window_from}>{start}</time>
      {" – "}<time dateTime={episode.window_to}>{start.slice(0, 10) === end.slice(0, 10) ? end.slice(11) : end}</time>
      {" · Giờ địa phương"}
    </p>
  );
}

export function AssistantPanel({ legacy, onLegacy, askRequest, ...picker }: EpisodePickerProps & {
  legacy: boolean;
  onLegacy: () => void;
  askRequest?: { id: number; prompt: string } | null;
}) {
  const { clusterId, current, selected } = picker;
  const archived = Boolean(selected);
  const episode = selected ?? current ?? undefined;
  const threads = useAssistantThreads(clusterId);
  const episodeId = episode?.episode_id;
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyButton = useRef<HTMLButtonElement>(null);
  function closeHistory() {
    setHistoryOpen(false);
    historyButton.current?.focus({ preventScroll: true });
  }
  const [view, setView] = useState<"initial" | "open" | "minimized">("initial");
  const [expanded, setExpanded] = useState(false);
  const open = view === "open";
  const launcher = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const lastAskId = useRef<number | null>(null);
  const minimize = () => { setHistoryOpen(false); setView("minimized"); };
  useGlobalShortcuts({
    onToggleAssistant: () => setView((currentView) => (currentView === "open" ? "minimized" : "open")),
  });
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      if (historyOpen) {
        setHistoryOpen(false);
        historyButton.current?.focus({ preventScroll: true });
      } else {
        setHistoryOpen(false);
        setView("minimized");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, historyOpen]);
  useEffect(() => {
    if (!askRequest || askRequest.id === lastAskId.current) return;
    lastAskId.current = askRequest.id;
    setHistoryOpen(false);
    setView("open");
    if (!legacy && !archived && episode?.status !== "resolved" && episodeId) {
      threads.setDraft(episodeId, askRequest.prompt);
    }
  }, [askRequest, episodeId, legacy, archived, episode?.status, threads]);
  useLayoutEffect(() => {
    if (view === "open") panel.current?.focus({ preventScroll: true });
    if (view === "minimized") launcher.current?.focus({ preventScroll: true });
  }, [view]);

  // Keep the active thread mounted when minimized so reading position and streams survive.
  return createPortal(<>
    {!open && (
      <Button ref={launcher} type="button" size="icon" title="Mở AI Assistant (Alt+A)" aria-label="Mở AI Assistant"
        className="fixed right-4 bottom-4 z-30 size-12 rounded-full border border-border shadow-lg sm:right-6 sm:bottom-6"
        onClick={() => setView("open")}>
        <Bot className="size-6" />
        {threads.get(episodeId).turn && <Loader2 className="absolute -top-1 -right-1 animate-spin rounded-full bg-card text-foreground" />}
      </Button>
    )}
    {view !== "initial" && (
      <section ref={panel} aria-labelledby="assistant-heading" tabIndex={-1}
        className={`fixed right-2 bottom-2 z-30 flex-col overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-2xl outline-none sm:right-6 sm:bottom-6 sm:max-h-[calc(100dvh-3rem)] ${
          expanded
            ? "h-[min(52rem,calc(100dvh-2rem))] w-[min(48rem,calc(100vw-2rem))]"
            : "h-[min(42rem,calc(100dvh-1rem))] w-[min(30rem,calc(100vw-1rem))]"
        } ${open ? "flex" : "hidden"}`}>
        <div className="shrink-0 space-y-2 border-b bg-muted/30 px-4 py-3">
          <div className="flex items-center gap-1.5">
            <h2 id="assistant-heading" className="mr-auto flex items-center gap-2 text-sm font-semibold">
              <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground"><Bot className="size-5" /></span>
              <span><span className="sr-only">Điều tra với </span>AI Assistant</span>
            </h2>
            <Button ref={historyButton} type="button" variant={historyOpen ? "secondary" : "ghost"} size="sm"
              aria-expanded={historyOpen} aria-label="Lịch sử trò chuyện"
              onClick={() => setHistoryOpen(!historyOpen)}>
              <History />Lịch sử
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="hidden sm:inline-flex"
              aria-label={expanded ? "Thu gọn khung AI Assistant" : "Mở rộng khung AI Assistant"}
              aria-pressed={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </Button>
            <Button type="button" variant="ghost" size="icon" aria-label="Thu nhỏ AI Assistant" onClick={minimize}>
              <Minus />
            </Button>
          </div>
          {legacy ? <div className="flex items-center justify-between text-xs text-muted-foreground">
            Lịch sử cũ · Chỉ đọc
            <Button type="button" variant="link" size="sm" onClick={() => { picker.onSelect(selected); closeHistory(); }}>
              Về hội thoại theo đợt
            </Button>
          </div>
            : episode && (
              <div className="space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">Hội thoại theo đợt{episode.episode !== undefined ? ` #${episode.episode}` : ""}</span>
                  <ReferenceChip value={episode.episode_id} label="ID đợt" />
                  {(archived || episode.status === "resolved") && (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">Đợt đã đóng · Chỉ đọc</span>
                  )}
                </div>
                <EpisodeWindow episode={episode} />
              </div>
            )}
        </div>
        {historyOpen && (
          <div className="max-h-[40%] shrink-0 space-y-3 overflow-y-auto overscroll-contain border-b p-3">
            <EpisodePicker {...picker} legacy={legacy} onSelect={(row) => { picker.onSelect(row); closeHistory(); }} />
            <div className="border-t pt-2">
              <Button type="button" size="sm" variant={legacy ? "secondary" : "ghost"} aria-pressed={legacy}
                onClick={() => { onLegacy(); closeHistory(); }}>
                <History />Lịch sử cũ · Chỉ đọc
              </Button>
            </div>
          </div>
        )}
        {legacy || episode ? (
          <AssistantThread key={legacy ? "cluster" : `episode:${episodeId}`} clusterId={clusterId}
            episode={legacy ? undefined : episode} threads={threads} open={open}
            readOnly={legacy || archived || episode?.status === "resolved"} />
        ) : (
          <p role="status" className="p-4 text-sm text-muted-foreground">
            Chưa xác định được đợt hiện tại. Bạn có thể đọc lịch sử hội thoại của cụm.
          </p>
        )}
      </section>
    )}
  </>, document.body);
}

function AssistantThread({ clusterId, episode, threads, readOnly, open }: {
  clusterId: string;
  episode?: IncidentEpisode;
  threads: ReturnType<typeof useAssistantThreads>;
  readOnly: boolean;
  open: boolean;
}) {
  const episodeId = episode?.episode_id;
  const { draft, turn, error } = threads.get(episodeId);
  const { data, isLoading, isError, isFetching, refetch } = useAssistantConversation(
    clusterId, episodeId, open && !readOnly && !turn,
  );
  const listRef = useRef<HTMLDivElement>(null);
  const followTop = useRef<number | null>(null);
  const messages = data?.messages ?? [];
  const conflict = error instanceof ApiError && error.status === 409;
  const rateLimited = error instanceof ApiError && error.status === 429;
  const pending = Boolean(turn);
  const composerDisabled = pending || isLoading || isError || conflict;
  const [ratings, setRatings] = useState<Record<number, AssistantFeedbackRating>>({});
  const [feedbackPending, setFeedbackPending] = useState<Record<number, boolean>>({});

  const handleFeedback = async (index: number, rating: AssistantFeedbackRating, comment?: string) => {
    if (feedbackPending[index]) return;
    setFeedbackPending((prev) => ({ ...prev, [index]: true }));
    try {
      const payload = comment
        ? { message_index: index, rating, comment }
        : { message_index: index, rating };
      await submitAssistantFeedback(clusterId, payload, episodeId);
      setRatings((prev) => ({ ...prev, [index]: rating }));
    } catch {
      // Khong chan luong doc hoi thoai neu gui feedback tam that bai.
    } finally {
      setFeedbackPending((prev) => ({ ...prev, [index]: false }));
    }
  };

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!open || !list || followTop.current === null) return;
    // Native scrolling can precede the scroll event during a streamed reply.
    if (list.scrollTop < followTop.current - FOLLOW_DISTANCE) {
      followTop.current = null;
      return;
    }
    list.scrollTop = list.scrollHeight;
    followTop.current = list.scrollTop;
  }, [open, messages.length, pending, turn?.text]);

  const handleSend = () => {
    const text = draft.trim();
    if (!text || !episodeId || readOnly || composerDisabled) return;
    followTop.current = listRef.current?.scrollTop ?? 0;
    void threads.send(episodeId, text);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={listRef} role="log" aria-label="Tin nhắn" tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 focus-visible:ring-1 focus-visible:ring-inset"
        onScroll={({ currentTarget: list }) => {
          if (!open) return;
          followTop.current = list.scrollHeight - list.scrollTop - list.clientHeight <= FOLLOW_DISTANCE
            ? list.scrollTop : null;
        }}>
        {isLoading && <Skeleton className="my-3 h-16" />}

        {isError && (
          <div role="alert" className="flex flex-wrap items-center gap-2 py-4 text-sm text-destructive">
            <p>Không tải được hội thoại này.</p>
            <Button type="button" variant="outline" size="sm" disabled={isFetching}
              onClick={() => void refetch()}>Thử tải lại hội thoại</Button>
          </div>
        )}

        {!isLoading && !isError && messages.length === 0 && !pending && (
          <div className="space-y-3 py-6 text-center">
            <p className="text-sm text-muted-foreground">
              {episodeId === undefined ? "Không có tin nhắn đã lưu theo cụm." : "Đợt này chưa có tin nhắn."}
            </p>
            {!readOnly && episodeId && (
              <div className="flex flex-wrap justify-center gap-2 px-1">
                {QUICK_PROMPTS.map((prompt) => (
                  <Button
                    key={prompt}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-auto max-w-full py-1.5 text-left text-xs whitespace-normal"
                    disabled={composerDisabled}
                    onClick={() => {
                      if (composerDisabled) return;
                      followTop.current = listRef.current?.scrollTop ?? 0;
                      void threads.send(episodeId, prompt);
                    }}
                  >
                    {prompt}
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="space-y-4 py-4">
          {messages.map((message, index) => (
            // Hoi thoai khong co id rieng tung message (xem contract) - dung
            // index la hop ly vi danh sach chi them vao cuoi, khong sap xep lai.
            <MessageBubble
              key={index}
              message={message}
              episode={episode}
              rating={ratings[index]}
              feedbackPending={feedbackPending[index]}
              onFeedback={message.role === "assistant" && message.content
                ? (rating, comment) => void handleFeedback(index, rating, comment)
                : undefined}
            />
          ))}
        </div>

        {turn && (
          <div className="space-y-3">
            <MessageBubble isStreaming message={{ role: "user", content: turn.question, created_at: "" }} />

            {turn.tools.map((tool, index) => (
              <MessageBubble
                key={`${tool}-${index}`}
                isStreaming={!turn.text && index === turn.tools.length - 1}
                message={{ role: "tool", content: null, created_at: "", name: tool }}
              />
            ))}
            {turn.text && (
              <MessageBubble
                isStreaming episode={episode}
                message={{ role: "assistant", content: turn.text, created_at: "" }}
              />
            )}
            <div className="flex items-center justify-between gap-2 py-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-2">
                <Loader2 className="h-3 w-3 animate-spin" />
                {turn.text
                  ? "AI đang trả lời…"
                  : "AI đang điều tra… (có thể mất đến 1–2 phút với câu hỏi cần tra cứu thêm)"}
              </span>
              <Button variant="ghost" size="sm" className="h-6 gap-1 px-2 text-xs"
                onClick={() => { if (episodeId) threads.stop(episodeId); }}>
                <Square className="h-3 w-3" />
                Dừng
              </Button>
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="my-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            <p>{conflict
              ? "Đợt đã đóng hoặc đã thay đổi. Câu hỏi vẫn được giữ ở đợt này."
              : rateLimited
                ? "Bạn đang gửi quá nhanh hoặc có yêu cầu khác đang chạy. Vui lòng đợi vài giây rồi thử lại."
                : "AI Assistant chưa trả lời được câu hỏi này."}
              {!conflict && !rateLimited && !readOnly && " Bạn có thể thử gửi lại."}</p>
            {!conflict && !readOnly && draft.trim() && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={handleSend}
                disabled={composerDisabled}
              >
                Gửi lại
              </Button>
            )}
          </div>
        )}
        {(conflict || readOnly) && draft && <p className="pb-3 text-sm whitespace-pre-wrap wrap-anywhere">Tin nháp: {draft}</p>}

      </div>

      {!readOnly && episodeId && (
        <AssistantComposer
          value={draft}
          disabled={composerDisabled}
          onChange={(value) => threads.setDraft(episodeId, value)}
          onSend={handleSend}
        />
      )}
    </div>
  );
}
