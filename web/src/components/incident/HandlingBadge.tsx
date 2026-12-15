import { CheckCircle2, Clock3, UserRound, UserRoundCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { IncidentHandling } from "@/lib/api";
import { formatRelative } from "@/lib/format";
import { handlingStyles, ownership } from "@/lib/incident-ownership";

const icons = { unassigned: UserRound, pending: Clock3, active: UserRoundCheck, resolved: CheckCircle2 };

export function HandlingBadge({ incident, available = true, compact, showTime }: {
  incident?: IncidentHandling | null; available?: boolean; compact?: boolean; showTime?: boolean;
}) {
  if (!incident) return <span className="text-xs text-muted-foreground">{available ? "—" : "Chưa khả dụng"}</span>;
  const { owner, closer, time, label, badge, summary } = ownership(incident);
  return (
    <span title={summary} className={compact ? "grid justify-items-start gap-0.5" : "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"}>
      <Badge variant="secondary" className={`h-auto max-w-full px-1.5 leading-tight text-[11px] whitespace-normal ${badge}`}>{label}</Badge>
      {owner && <span className="text-xs font-medium whitespace-normal [overflow-wrap:anywhere]">{owner}</span>}
      {closer && <span className="text-xs whitespace-normal text-muted-foreground [overflow-wrap:anywhere]">Đóng bởi {closer}</span>}
      {showTime && time && <span className="text-xs text-muted-foreground">{formatRelative(time)}</span>}
    </span>
  );
}

export function HandlingIcon({ incident }: { incident: IncidentHandling }) {
  const { state, label, color } = ownership(incident);
  const Icon = icons[state];
  return <Icon aria-label={label} className={`size-3.5 ${color}`} />;
}

export function HandlingLegend({ radar = false }: { radar?: boolean }) {
  return (
    <ul aria-label="Chú giải xử lý" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {(Object.keys(icons) as (keyof typeof icons)[]).map((key) => {
        const Icon = icons[key];
        const style = handlingStyles[key];
        return (
          <li key={key} className="inline-flex items-center gap-1">
            {radar ? <span className={`size-2.5 rounded-full border-2 border-current ${style.color}`} /> : <Icon className={`size-3.5 ${style.color}`} />}
            {style.label}
          </li>
        );
      })}
    </ul>
  );
}
