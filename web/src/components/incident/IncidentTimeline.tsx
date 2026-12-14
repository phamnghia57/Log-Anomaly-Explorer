import type { AssignmentEvent, IncidentEpisode } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

const dispositionLabels = { confirmed_incident: "Sự cố thật", false_positive: "Báo động giả" };

function EventTime({ value }: { value: string }) {
  return <time dateTime={value}>{formatDateTime(value)}</time>;
}

function AssignmentEntry({ event }: { event: AssignmentEvent }) {
  const { actor, from_user: from, to_user: to, at, reason } = event;
  const description = {
    acknowledge: actor + " tiếp nhận",
    assign: actor + " giao việc cho " + to,
    reassign: actor + " chuyển việc từ " + from + " sang " + to,
    unassign: actor + " trả việc của " + from + " về danh sách chưa phân công",
  }[event.action];
  return (
    <li className="wrap-anywhere">
      {description} lúc <EventTime value={at} />
      {reason && <p className="mt-0.5 whitespace-pre-wrap text-muted-foreground">Lý do · {reason}</p>}
    </li>
  );
}

export function IncidentTimeline({ episode }: { episode: IncidentEpisode }) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "giờ địa phương";

  return (
    <section className="space-y-2" aria-label="Timeline điều tra">
      <h3 className="text-sm font-medium">Timeline điều tra</h3>
      <p className="text-xs text-muted-foreground">Múi giờ: {timeZone}</p>
      {episode.status === "resolved" && episode.assigned_to && (
        <p className="text-sm wrap-anywhere">Phụ trách khi đóng · <strong>{episode.assigned_to}</strong></p>
      )}
      <ol className="space-y-2 border-s pl-4 text-sm wrap-anywhere">
        <li>
          {episode.detected_at ? <>Phát hiện · <EventTime value={episode.detected_at} /></> : "Không có mốc phát hiện"}
        </li>
        {episode.assignment_history?.map((event, index) => (
          <AssignmentEntry key={index} event={event} />
        ))}
        {!episode.assignment_history?.length && episode.acknowledged_at && <li>{episode.acknowledged_by || "Người xử lý"} tiếp nhận lúc <EventTime value={episode.acknowledged_at} /></li>}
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
