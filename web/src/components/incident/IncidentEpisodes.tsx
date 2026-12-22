import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { IncidentEpisode } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useIncidentEpisodes } from "@/lib/queries";

export type EpisodePickerProps = {
  clusterId: string;
  current: IncidentEpisode | null;
  selected?: IncidentEpisode;
  onSelect: (episode?: IncidentEpisode) => void;
  refreshMs: number | false;
};

export function IncidentEpisodes(props: EpisodePickerProps) {
  const [isOpen, setOpen] = useState(false);
  return (
    <details className="rounded-xl border bg-card p-4" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-semibold">Lịch sử các đợt</summary>
      {isOpen && <div className="mt-3"><EpisodePicker {...props} /></div>}
    </details>
  );
}

export function EpisodePicker({ clusterId, current, selected, onSelect, refreshMs, legacy }: EpisodePickerProps & {
  legacy?: boolean;
}) {
  const [cursors, setCursors] = useState<number[]>([]);
  const query = useIncidentEpisodes(clusterId, cursors.at(-1) ?? null, true, refreshMs);
  const history = query.data?.history;
  const next = query.data?.next_before;

  return (
    <div className="space-y-3">
      <Button type="button" size="sm" variant={selected || legacy ? "outline" : "secondary"} aria-pressed={!selected && !legacy}
        onClick={() => onSelect()}>
        Đợt hiện tại{current?.episode ? ` · #${current.episode}` : ""}
      </Button>
      {query.isPending ? <p role="status" className="text-sm text-muted-foreground">Đang tải các đợt…</p>
        : query.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
            <span>Không tải được lịch sử các đợt.</span>
            <Button type="button" size="sm" variant="outline" onClick={() => void query.refetch()}>Thử lại</Button>
          </div>
        ) : history?.length ? (
          <ul className="space-y-1">
            {history.map((row) => (
              <li key={row.episode_id}>
                <Button type="button" size="sm" className="h-auto max-w-full justify-start text-left whitespace-normal"
                  variant={!legacy && selected?.episode_id === row.episode_id ? "secondary" : "ghost"}
                  aria-pressed={!legacy && selected?.episode_id === row.episode_id}
                  onClick={() => onSelect(row)}>
                  Đợt #{row.episode} · Đã đóng{row.resolved_at && ` · ${formatDateTime(row.resolved_at)}`}
                </Button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">Chưa có đợt trước.</p>}
      {(cursors.length > 0 || next != null) && (
        <nav aria-label="Phân trang lịch sử các đợt" className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Trang {cursors.length + 1}</span>
          <Button type="button" size="sm" variant="outline" disabled={!cursors.length}
            onClick={() => setCursors((value) => value.slice(0, -1))}>Trang trước</Button>
          <Button type="button" size="sm" variant="outline" disabled={next == null || query.isFetching}
            onClick={() => { if (next != null) setCursors((value) => [...value, next]); }}>Trang sau</Button>
        </nav>
      )}
    </div>
  );
}
