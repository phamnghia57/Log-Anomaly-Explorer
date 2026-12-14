import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useAssignees } from "@/hooks/use-assignees";
import type { IncidentAction, IncidentHandling } from "@/lib/api";
import { ApiError } from "@/lib/api-base";
import { formatDateTime } from "@/lib/format";
import { ownership } from "@/lib/incident-ownership";
import { useUpdateIncident } from "@/lib/queries";

const titles = { assign: "Giao việc", reassign: "Chuyển việc", unassign: "Trả việc" };

type Draft = {
  action: keyof typeof titles;
  incident: IncidentHandling;
  target: string;
  reason: string;
};

export function AssignmentActions({ clusterId, incident, compact }: {
  clusterId: string; incident: IncidentHandling; compact?: boolean;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const mutation = useUpdateIncident(clusterId);
  const { owner } = ownership(incident);
  const directory = useAssignees(Boolean(draft) || (incident.status === "open" && !!owner));
  const viewer = directory.data?.viewer;
  const choices = (directory.data?.usernames ?? []).filter((name) => name !== viewer && name !== owner);
  const canAccept = incident.status === "open" && (!owner || owner === viewer);
  const stale = draft && (draft.incident.episode_id !== incident.episode_id
    || draft.incident.revision !== incident.revision || incident.status === "resolved");
  const status = mutation.error instanceof ApiError ? mutation.error.status : undefined;
  const error = stale || status === 409 ? "Sự cố đã thay đổi. Vui lòng kiểm tra lại người phụ trách."
    : status === 422 ? "Không thể giao cho tài khoản này. Hãy chọn thành viên đang hoạt động."
    : mutation.error ? "Không lưu được trạng thái. Vui lòng thử lại." : null;
  const valid = draft && !stale && status !== 409 && !mutation.isPending
    && (draft.action === "assign" || draft.reason.trim().length > 0)
    && (draft.action === "unassign" || choices.includes(draft.target));

  function open(action: Draft["action"]) {
    mutation.reset();
    setDraft({ action, incident, target: "", reason: "" });
  }

  function save(change: Exclude<IncidentAction, { action: "resolve" }>) {
    mutation.mutate(change, {
      onSuccess: () => {
        setDraft(null);
        toast.success(change.action === "acknowledge" ? "Đã tiếp nhận sự cố"
          : change.action === "unassign" ? "Đã trả việc về danh sách chưa phân công"
          : `Đã giao cho ${change.assigned_to} · Chờ tiếp nhận`);
      },
      onError: (failure) => {
        if (failure instanceof ApiError && failure.status === 422) void directory.refetch();
        if (failure instanceof ApiError && failure.status === 409) toast.error("Sự cố đã thay đổi. Đang tải lại dữ liệu.");
      },
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !valid) return;
    const base = { episode_id: draft.incident.episode_id, expected_revision: draft.incident.revision ?? 0 };
    const reason = draft.reason.trim();
    if (draft.action === "unassign") save({ ...base, action: "unassign", reason });
    else if (draft.action === "reassign") save({ ...base, action: "reassign", assigned_to: draft.target, reason });
    else save({ ...base, action: "assign", assigned_to: draft.target });
  }

  if (incident.status === "resolved" && !draft) return null;
  const operation = owner ? "reassign" : "assign";
  return (
    <>
      {owner && !compact && (
        <p className="w-full text-sm wrap-anywhere">
          Phụ trách <strong>{owner}</strong>
          {incident.assigned_by && <span className="text-muted-foreground"> · {incident.assigned_by === owner
            ? "Tự tiếp nhận" : `Được giao bởi ${incident.assigned_by}`}
            {incident.assigned_at && ` lúc ${formatDateTime(incident.assigned_at)}`}</span>}
        </p>
      )}
      {canAccept && (
        <Button size="sm" variant="outline" disabled={mutation.isPending}
          onClick={() => save({ action: "acknowledge", episode_id: incident.episode_id, expected_revision: incident.revision })}>
          Tiếp nhận
        </Button>
      )}
      <Button size="sm" variant="outline" disabled={mutation.isPending} onClick={() => open(operation)}>
        {titles[operation]}
      </Button>
      {owner && (
        <Button size="sm" variant="ghost" disabled={mutation.isPending} onClick={() => open("unassign")}>
          Trả việc
        </Button>
      )}
      {!draft && error && <p role="alert" className="w-full text-sm text-destructive">{error}</p>}
      {!draft && owner && incident.status === "open" && directory.isError && (
        <Button size="sm" variant="outline" onClick={() => void directory.refetch()}>Tải lại thành viên</Button>
      )}
      <Dialog open={!!draft} onOpenChange={(isOpen) => {
        if (!isOpen && !mutation.isPending) {
          setDraft(null);
          mutation.reset();
        }
      }}>
        {draft && (
          <DialogContent className="max-h-[90dvh] overflow-y-auto">
            <DialogTitle>{titles[draft.action]}</DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {draft.action === "unassign" ? `Trả việc của ${draft.incident.assigned_to} về danh sách chưa phân công.`
                : "Người được giao cần bấm Tiếp nhận. Hệ thống vẫn xét cảnh báo trong lúc chờ."}
            </DialogDescription>
            <form className="space-y-4" onSubmit={submit}>
              {draft.action !== "unassign" && (
                <div className="space-y-2">
                  {draft.action === "reassign" && <p className="text-sm wrap-anywhere">Chuyển từ <strong>{draft.incident.assigned_to}</strong></p>}
                  <Label htmlFor="team-target">Giao cho</Label>
                  <select id="team-target" required className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                    value={draft.target} disabled={directory.isPending || mutation.isPending}
                    onChange={(e) => setDraft({ ...draft, target: e.target.value })}>
                    <option value="" disabled>{directory.isPending ? "Đang tải…" : "Chọn thành viên"}</option>
                    {choices.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                  {directory.isError ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => void directory.refetch()}>Tải lại thành viên</Button>
                  ) : !directory.isPending && !choices.length && (
                    <p className="text-sm text-muted-foreground">Không có admin khác phù hợp để giao việc.</p>
                  )}
                </div>
              )}
              {draft.action !== "assign" && (
                <div className="space-y-2">
                  <Label htmlFor="team-reason">Lý do {draft.action === "reassign" ? "chuyển" : "trả"} việc</Label>
                  <textarea id="team-reason" required maxLength={500} rows={3} disabled={mutation.isPending}
                    className="w-full rounded-md border bg-background p-2 text-sm" value={draft.reason}
                    onChange={(e) => setDraft({ ...draft, reason: e.target.value })} />
                </div>
              )}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={mutation.isPending}
                  onClick={() => { setDraft(null); mutation.reset(); }}>Hủy</Button>
                <Button type="submit" disabled={!valid}>Xác nhận</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
