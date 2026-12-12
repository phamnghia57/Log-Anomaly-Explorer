import type { IncidentEpisode } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

const dispositionLabels = { confirmed_incident: "Sự cố thật", false_positive: "Báo động giả" };

function EventTime({ value }: { value: string }) {
  return <time dateTime={value}>{formatDateTime(value)}</time>;
}

export function IncidentTimeline({ episode }: { episode: IncidentEpisode }) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "giờ địa phương";

  return (
    <section className="space-y-2" aria-label="Timeline điều tra">
      <h3 className="text-sm font-medium">Timeline điều tra</h3>
      <p className="text-xs text-muted-foreground">Múi giờ: {timeZone}</p>
      <ol className="space-y-2 border-s pl-4 text-sm">
        <li>
          {episode.detected_at ? <>Phát hiện · <EventTime value={episode.detected_at} /></> : "Không có mốc phát hiện"}
        </li>
        {episode.acknowledged_at && <li>{episode.acknowledged_by || "Người xử lý"} tiếp nhận lúc <EventTime value={episode.acknowledged_at} /></li>}
        {episode.resolved_at && <li>{episode.resolved_by || "Người xử lý"} đóng lúc <EventTime value={episode.resolved_at} /></li>}
      </ol>
      {episode.disposition && <p className="text-sm">{dispositionLabels[episode.disposition]}</p>}
      {episode.note && <p className="whitespace-pre-wrap wrap-anywhere text-sm">{episode.note}</p>}
      <p className="text-xs text-muted-foreground">
        Khoảng bằng chứng: <EventTime value={episode.window_from} /> – <EventTime value={episode.window_to} />
      </p>
    </section>
  );
}
