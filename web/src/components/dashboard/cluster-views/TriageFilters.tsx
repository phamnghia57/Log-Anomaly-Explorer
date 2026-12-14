import { Button } from "@/components/ui/button";
import { useAssignees } from "@/hooks/use-assignees";
import type { TriageMode, WorkFilter } from "@/lib/api";
import { workLabels, type useClusterTriage } from "./use-cluster-triage";

const modes: Record<TriageMode, string> = { needs_attention: "Cần xử lý", resolved: "Đã đóng", all: "Tất cả" };
const selectStyle = "h-8 max-w-full rounded-lg border bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring";

export function TriageFilters({ triage }: { triage: ReturnType<typeof useClusterTriage> }) {
  const { mode, work, assignee, selectFilters } = triage;
  const directory = useAssignees(mode === "needs_attention");
  const names = directory.data?.usernames ?? [];
  const data = triage.isError || triage.isPlaceholderData ? undefined : triage.data;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div role="group" aria-label="Trạng thái xử lý" className="flex flex-wrap gap-1">
        {(Object.keys(modes) as TriageMode[]).map((value) => (
          <Button key={value} type="button" size="sm" variant={mode === value ? "secondary" : "ghost"}
            aria-pressed={mode === value} aria-label={modes[value]} onClick={() => { if (mode !== value) selectFilters(value); }}>
            {modes[value]}
            {data?.mode_counts?.[value] != null && <span className="text-xs tabular-nums text-muted-foreground">{data.mode_counts[value]}</span>}
          </Button>
        ))}
      </div>
      {mode === "needs_attention" && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <select className={selectStyle} aria-label="Lọc công việc" value={work}
            onChange={(e) => selectFilters(mode, e.target.value as WorkFilter, assignee)}>
            {(Object.keys(workLabels) as WorkFilter[]).map((value) => (
              <option key={value} value={value}>{workLabels[value]}{data?.work_counts?.[value] != null ? ` (${data.work_counts[value]})` : ""}</option>
            ))}
          </select>
          <select className={selectStyle} aria-label="Người phụ trách" value={assignee ?? ""}
            onChange={(e) => selectFilters(mode, work, e.target.value)}>
            <option value="">Mọi người</option>
            {assignee && !names.includes(assignee) && <option value={assignee}>{assignee}</option>}
            {names.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          {directory.isError && <Button size="sm" variant="outline" onClick={() => void directory.refetch()}>Tải lại thành viên</Button>}
        </div>
      )}
    </div>
  );
}
