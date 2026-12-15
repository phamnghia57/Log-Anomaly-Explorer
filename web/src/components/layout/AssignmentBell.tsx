import { useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { Popover } from "radix-ui";
import { Link, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/hooks/use-auth-session";
import { NOTIFICATION_PAGE_SIZE, type AssignmentNotification } from "@/lib/api";
import { formatDateTime, formatRelative } from "@/lib/format";
import { CLUSTER_TRIAGE_QUERY_KEY, useAssignmentNotifications } from "@/lib/queries";

const queueSearch = "?view=table&mode=needs_attention&work=pending_mine&range=7d";

export function AssignmentBell() {
  const session = useAuthSession();
  return session ? <Inbox key={session.session_id} sessionId={session.session_id} /> : null;
}

function Inbox({ sessionId }: { sessionId: string }) {
  const [open, setOpen] = useState(false);
  const [offset, setOffset] = useState(0);
  const query = useAssignmentNotifications(sessionId, offset);
  const client = useQueryClient();
  const location = useLocation();
  const description = useId();
  const total = query.data?.total;
  const items = query.data?.items ?? [];
  const latest = items[0];
  const previous = useRef<AssignmentNotification | null | undefined>(undefined);

  // Compare the newest assignment, not just the count. A handover can replace
  // a pending task without changing the total. The initial load is silent.
  useEffect(() => {
    if (offset !== 0 || total === undefined || query.isError) return;
    const before = previous.current;
    if (before !== undefined && latest && !open &&
        (!before || Date.parse(latest.assigned_at) > Date.parse(before.assigned_at)
          || (latest.episode_id === before.episode_id && latest.revision > before.revision))) {
      toast.info("Bạn có việc mới chờ tiếp nhận", { id: "assignment-update" });
    }
    previous.current = latest ?? null;
  }, [latest, total, offset, open, query.isError]);

  if (offset && total !== undefined && offset >= total) setOffset(0);

  function toggle(next: boolean) {
    setOpen(next);
    if (!next) setOffset(0);
    else if (!query.isFetching) void query.refetch();
  }

  const summary = query.isError ? "Chưa cập nhật được thông báo"
    : total === undefined ? "Đang tải thông báo" : `${total} việc chờ bạn tiếp nhận`;
  return (
    <Popover.Root open={open} onOpenChange={toggle}>
      <Popover.Trigger asChild>
        <Button type="button" variant="outline" size="icon" aria-label="Thông báo công việc"
          title={summary} aria-describedby={description} className="relative">
          <Bell aria-hidden="true" />
          {(query.isError || !!total) && (
            <span aria-hidden="true" className="absolute -top-1.5 -right-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-semibold text-primary-foreground tabular-nums ring-2 ring-background">
              {query.isError ? "!" : total && total > 99 ? "99+" : total}
            </span>
          )}
        </Button>
      </Popover.Trigger>
      <span id={description} className="sr-only" aria-live="polite">{summary}</span>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={10} collisionPadding={10} aria-label="Việc chờ tôi nhận"
          className="z-50 flex max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[min(23rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl border bg-popover text-sm text-popover-foreground shadow-lg">
          <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
            <div>
              <h2 className="font-semibold">Chờ tôi nhận {total !== undefined && !query.isError && `(${total})`}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">Cập nhật mỗi 15 giây</p>
            </div>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Làm mới thông báo"
              disabled={query.isFetching} onClick={() => void query.refetch()}>
              <RefreshCw className={query.isFetching ? "motion-safe:animate-spin" : ""} aria-hidden="true" />
            </Button>
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain" aria-busy={query.isFetching}>
            {query.isError ? (
              <div className="space-y-2 px-4 py-5 text-center">
                <p role="alert">Chưa tải được thông báo công việc.</p>
                <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>Thử lại</Button>
              </div>
            ) : query.isPending ? (
              <p className="p-5 text-center text-muted-foreground">Đang tải thông báo…</p>
            ) : !items.length ? (
              <div className="flex flex-col items-center gap-2 p-6 text-muted-foreground">
                <CheckCheck className="size-5" aria-hidden="true" />
                <p>Không có việc chờ bạn tiếp nhận.</p>
              </div>
            ) : (
              <ul key={offset} className="divide-y">
                {items.map((item) => (
                  <li key={item.episode_id}>
                    <Link className="block space-y-1 px-4 py-3 hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                      to={`/clusters/${encodeURIComponent(item.cluster_id)}`}
                      state={{ assignmentEpisodeId: item.episode_id, dashboardSearch: location.pathname === "/" ? location.search : queueSearch }}
                      onClick={() => {
                        toggle(false);
                        void client.invalidateQueries({ queryKey: ["cluster", item.cluster_id] });
                      }}>
                      <span className="flex items-baseline justify-between gap-3">
                        <strong className="truncate font-medium">{item.service}</strong>
                        <time className="shrink-0 text-xs text-muted-foreground" dateTime={item.assigned_at}
                          title={formatDateTime(item.assigned_at)}>{formatRelative(item.assigned_at)}</time>
                      </span>
                      <span className="line-clamp-2 font-mono text-xs wrap-anywhere">{item.signature || item.cluster_id}</span>
                      <span className="block text-xs text-muted-foreground wrap-anywhere">Đợt #{item.episode} · Giao bởi {item.assigned_by}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-1 border-t px-3 py-2">
            <Button variant="link" size="sm" asChild>
              <Link to={`/${queueSearch}`} onClick={() => {
                toggle(false);
                void client.invalidateQueries({ queryKey: CLUSTER_TRIAGE_QUERY_KEY });
              }}>Xem trên Dashboard · 7 ngày</Link>
            </Button>
            {(offset > 0 || (total ?? 0) > NOTIFICATION_PAGE_SIZE) && (
              <div className="flex items-center gap-1 text-xs tabular-nums">
                <Button size="icon-sm" variant="outline" aria-label="Thông báo trang trước"
                  disabled={offset === 0 || query.isFetching} onClick={() => setOffset(offset - NOTIFICATION_PAGE_SIZE)}>
                  <ChevronLeft aria-hidden="true" />
                </Button>
                {offset / NOTIFICATION_PAGE_SIZE + 1}
                <Button size="icon-sm" variant="outline" aria-label="Thông báo trang sau"
                  disabled={query.isFetching || offset + NOTIFICATION_PAGE_SIZE >= Math.min(total ?? 0, 10_000)}
                  onClick={() => setOffset(offset + NOTIFICATION_PAGE_SIZE)}>
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
