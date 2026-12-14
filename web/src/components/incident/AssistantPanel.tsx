import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import { Bot, Loader2, Search, Send, Square, User } from "lucide-react";
import type { AssistantMessage, IncidentEpisode } from "@/lib/api";
import { ApiError } from "@/lib/api-base";
import { formatDateTime } from "@/lib/format";
import { useAssistantConversation } from "@/lib/queries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAssistantThreads } from "./use-assistant-threads";

const TOOL_LABELS: Record<string, string> = {
  get_cluster_history: "Đang xem xu hướng anomaly score…",
  search_related_logs: "Đang tìm log liên quan…",
  list_active_clusters: "Đang kiểm tra các cụm khác đang bất thường…",
  get_trace: "Đang xem trace của đợt…",
};
const FOLLOW_DISTANCE = 80;

function assistantLink(url: string): string | undefined {
  try {
    const link = new URL(url);
    if (link.protocol === "http:" || link.protocol === "https:") return link.href;
  } catch {
    return undefined;
  }
}

function MessageBubble({ message, isStreaming = false }: { message: AssistantMessage; isStreaming?: boolean }) {
  // role=tool: ket qua AI tu tra cuu (xem query-api/src/assistant/tools.py) -
  // hien dong trang thai ngan, khong phai bubble chat.
  if (message.role === "tool") {
    return (
      <div className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
        <Search className="h-3 w-3 shrink-0" />
        {TOOL_LABELS[message.name ?? ""] ?? `Đang tra cứu (${message.name})…`}
      </div>
    );
  }

  // assistant message chi co tool_calls, khong co content: da hien qua dong
  // "tool" ngay sau no, khong can render bubble rong.
  if (!message.content) return null;

  const isUser = message.role === "user";
  const createdAt = message.created_at;
  const hasTimestamp = typeof createdAt === "string" && Number.isFinite(Date.parse(createdAt));
  return (
    <div className={`flex gap-2 py-1.5 ${isUser ? "flex-row-reverse" : ""}`}>
      <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted">
        {isUser ? <User className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
      </div>
      <div className="min-w-0 max-w-[85%]">
        <div
          className={`rounded-lg px-3 py-2 text-sm [overflow-wrap:anywhere] ${
            isUser ? "bg-primary text-primary-foreground whitespace-pre-wrap" : "bg-muted"
          }`}
        >
          {isUser ? message.content : (
            <div className="space-y-2 [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_code]:font-mono [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:rounded-md [&_pre]:bg-background [&_pre]:p-3 [&_pre]:whitespace-pre-wrap [&_ul]:list-disc [&_ul]:pl-5">
              <Markdown skipHtml disallowedElements={["img"]} urlTransform={assistantLink}>
                {message.content}
              </Markdown>
            </div>
          )}
        </div>
        {!isStreaming && (
          <p className={`mt-1 px-1 text-xs tabular-nums text-muted-foreground ${isUser ? "text-right" : ""}`}>
            {hasTimestamp ? <time dateTime={createdAt}>{formatDateTime(createdAt)}</time> : "Không rõ thời điểm"}
          </p>
        )}
      </div>
    </div>
  );
}

export function AssistantPanel({ clusterId, episode, archived = false }: {
  clusterId: string; episode?: IncidentEpisode; archived?: boolean;
}) {
  const threads = useAssistantThreads(clusterId);
  const episodeId = episode?.episode_id;
  const [mode, setMode] = useState({ episodeId, legacy: false });
  if (mode.episodeId !== episodeId) setMode({ episodeId, legacy: false });
  const legacy = mode.episodeId === episodeId && mode.legacy;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <section aria-labelledby="assistant-heading" className="flex min-w-0 flex-col rounded-xl border bg-card">
      <div className="space-y-2 border-b px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="assistant-heading" className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground">
            <Bot className="h-4 w-4 shrink-0" />
            Điều tra với AI Assistant
          </h2>
          <Button type="button" variant="outline" size="sm" onClick={() => setMode({ episodeId, legacy: !legacy })}>
            {legacy ? "Về hội thoại theo đợt" : "Lịch sử hội thoại của cụm"}
          </Button>
        </div>
        {legacy ? <p className="text-xs text-muted-foreground">Hội thoại của cụm · Chỉ đọc</p>
          : episode && (
            <div className="space-y-1 text-xs text-muted-foreground">
              <p>Hội thoại theo đợt{episode.episode !== undefined ? ` #${episode.episode}` : ""} ·{" "}
                <span className="break-all font-mono">{episode.episode_id}</span></p>
              <p>Đợt đang xem bắt đầu lúc <time dateTime={episode.window_from}>{formatDateTime(episode.window_from)}</time>
                {" "}đến <time dateTime={episode.window_to}>{formatDateTime(episode.window_to)}</time>
                {timeZone && ` (${timeZone})`}
              </p>
              {(archived || episode.status === "resolved") && <p>Đợt đã đóng · Chỉ đọc</p>}
            </div>
          )}
      </div>
      {legacy || episode ? (
        <AssistantThread key={legacy ? "cluster" : `episode:${episodeId}`} clusterId={clusterId}
          episodeId={legacy ? undefined : episodeId} threads={threads}
          readOnly={legacy || archived || episode?.status === "resolved"} />
      ) : (
        <p role="status" className="p-4 text-sm text-muted-foreground">
          Chưa xác định được đợt hiện tại. Bạn có thể đọc lịch sử hội thoại của cụm.
        </p>
      )}
    </section>
  );
}

function AssistantThread({ clusterId, episodeId, threads, readOnly }: {
  clusterId: string;
  episodeId?: string;
  threads: ReturnType<typeof useAssistantThreads>;
  readOnly: boolean;
}) {
  const { data, isLoading, isError, isFetching, refetch } = useAssistantConversation(clusterId, episodeId);
  const { draft, turn, error } = threads.get(episodeId);
  const bottomRef = useRef<HTMLDivElement>(null);
  const followFromScrollY = useRef<number | null>(null);
  const messages = data?.messages ?? [];
  const conflict = error instanceof ApiError && error.status === 409;
  const pending = Boolean(turn);
  const composerDisabled = pending || isLoading || isError || conflict;

  useEffect(() => {
    const updateFollowLatest = () => {
      const bottom = bottomRef.current?.getBoundingClientRect().bottom;
      followFromScrollY.current = bottom !== undefined && bottom <= window.innerHeight + FOLLOW_DISTANCE
        ? window.scrollY
        : null;
    };
    window.addEventListener("scroll", updateFollowLatest, { passive: true });
    return () => window.removeEventListener("scroll", updateFollowLatest);
  }, []);

  useEffect(() => {
    const bottom = bottomRef.current;
    const previousScrollY = followFromScrollY.current;
    if (!bottom || previousScrollY === null) return;

    // The page may already have moved even if its scroll event is still pending.
    if (window.scrollY < previousScrollY - FOLLOW_DISTANCE
      && bottom.getBoundingClientRect().bottom > window.innerHeight + FOLLOW_DISTANCE) {
      followFromScrollY.current = null;
      return;
    }

    bottom.scrollIntoView({ block: "end" });
    followFromScrollY.current = window.scrollY;
  }, [messages.length, pending, turn?.text]);

  const handleSend = () => {
    const text = draft.trim();
    if (!text || !episodeId || readOnly || composerDisabled) return;
    followFromScrollY.current = window.scrollY;
    void threads.send(episodeId, text);
  };

  return (
    <div ref={bottomRef} className="min-w-0">
      <div className="min-w-0 px-4">
        {isLoading && <Skeleton className="my-3 h-16" />}

        {isError && (
          <div role="alert" className="flex flex-wrap items-center gap-2 py-4 text-sm text-destructive">
            <p>Không tải được hội thoại này.</p>
            <Button type="button" variant="outline" size="sm" disabled={isFetching}
              onClick={() => void refetch()}>Thử tải lại hội thoại</Button>
          </div>
        )}

        {!isLoading && !isError && messages.length === 0 && !pending && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {episodeId === undefined ? "Không có tin nhắn đã lưu theo cụm." : "Đợt này chưa có tin nhắn."}
          </p>
        )}

        <div className="py-2">
          {messages.map((message, index) => (
            // Hoi thoai khong co id rieng tung message (xem contract) - dung
            // index la hop ly vi danh sach chi them vao cuoi, khong sap xep lai.
            <MessageBubble key={index} message={message} />
          ))}
        </div>

        {turn && (
          <>
            {turn.tool && (
              <MessageBubble
                message={{ role: "tool", content: null, created_at: "", name: turn.tool }}
              />
            )}
            {turn.text && (
              <MessageBubble
                isStreaming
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
          </>
        )}

        {error && (
          <div role="alert" className="my-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            <p>{conflict ? "Đợt đã đóng hoặc đã thay đổi. Câu hỏi vẫn được giữ ở đợt này."
              : "AI Assistant chưa trả lời được câu hỏi này."}
              {!conflict && !readOnly && " Bạn có thể thử gửi lại."}</p>
          </div>
        )}
        {(conflict || readOnly) && draft && <p className="pb-3 text-sm whitespace-pre-wrap wrap-anywhere">Tin nháp: {draft}</p>}

      </div>

      {!readOnly && episodeId && <div className="flex items-center gap-2 border-t p-3">
        <Input
          className="min-w-0 flex-1"
          value={draft}
          onChange={(event) => threads.setDraft(episodeId, event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              handleSend();
            }
          }}
          placeholder="Hỏi về nguyên nhân, cách sửa…"
          disabled={composerDisabled}
        />
        <Button
          size="sm"
          onClick={handleSend}
          disabled={!draft.trim() || composerDisabled}
          aria-label="Gửi câu hỏi"
        >
          <Send className="h-4 w-4" />
        </Button>
      </div>}
    </div>
  );
}
