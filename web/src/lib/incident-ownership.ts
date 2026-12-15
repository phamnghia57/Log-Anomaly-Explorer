import type { IncidentHandling } from "./api";
import { formatDateTime } from "./format";

export const handlingStyles = {
  unassigned: { label: "Chưa phân công", badge: "bg-muted text-muted-foreground", color: "text-muted-foreground" },
  pending: { label: "Chờ tiếp nhận", badge: "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200", color: "text-orange-600 dark:text-orange-400" },
  active: { label: "Đang xử lý", badge: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200", color: "text-blue-600 dark:text-blue-400" },
  resolved: { label: "Đã đóng", badge: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200", color: "text-violet-600 dark:text-violet-400" },
};

export function ownership(incident: IncidentHandling) {
  const owner = incident.assigned_to ?? incident.acknowledged_by;
  const state: keyof typeof handlingStyles = incident.status === "resolved" ? "resolved" : incident.status === "acknowledged" ? "active"
    : owner ? "pending" : "unassigned";
  const style = handlingStyles[state];
  const time = incident.resolved_at ?? incident.acknowledged_at ?? incident.assigned_at;
  const closer = incident.resolved_by !== owner ? incident.resolved_by : undefined;
  const summary = [style.label, owner, closer && `Đóng bởi ${closer}`, time && formatDateTime(time)].filter(Boolean).join(" · ");
  return { state, ...style, owner, closer, time, summary };
}
