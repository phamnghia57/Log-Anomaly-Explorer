import { RefreshCw } from "lucide-react";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";

export function IncidentRefreshBar({
  updatedAt,
  isFetching,
  onRefresh,
}: {
  updatedAt: number;
  isFetching: boolean;
  onRefresh: () => void;
}) {
  const iso = updatedAt > 0 ? new Date(updatedAt).toISOString() : null;

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {iso && (
        <span>
          Cập nhật lúc <time dateTime={iso} className="tabular-nums">{formatDateTime(iso)}</time>
        </span>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onRefresh}
        disabled={isFetching}
        aria-label="Làm mới dữ liệu cụm"
        className="h-7 gap-1.5 px-2.5 text-xs"
      >
        <RefreshCw className={isFetching ? "size-3.5 animate-spin" : "size-3.5"} />
        Làm mới
      </Button>
    </div>
  );
}
