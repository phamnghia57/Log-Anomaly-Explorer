import { getJaegerTraceUrl, type StructuredLog } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { CopyValue } from "@/components/CopyValue";
import { LevelTag } from "@/components/StatusBadge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Bot, ExternalLink } from "lucide-react";

export function LogDetailDialog({
  log,
  open,
  onOpenChange,
  onAskAssistant,
}: {
  log: StructuredLog | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAskAssistant?: (log: StructuredLog) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        {log && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 font-mono text-base">
                <LevelTag level={log.level} />
                {log.service}
              </DialogTitle>
              <DialogDescription>{formatDateTime(log.timestamp)}</DialogDescription>
            </DialogHeader>

            <p className="text-sm">{log.message}</p>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
              <div className="flex gap-1">
                <dt className="font-medium text-muted-foreground">trace_id:</dt>
                <dd className="truncate font-mono">{log.trace_id}</dd>
                {log.trace_id && <CopyValue value={log.trace_id} label="trace ID" />}
              </div>
              <div className="flex gap-1">
                <dt className="font-medium text-muted-foreground">span_id:</dt>
                <dd className="truncate font-mono">{log.span_id}</dd>
              </div>
            </dl>

            {(getJaegerTraceUrl(log.trace_id) || onAskAssistant) && (
              <div className="flex flex-wrap items-center gap-2">
                {getJaegerTraceUrl(log.trace_id) && (
                  <Button variant="outline" size="sm" className="w-fit gap-1.5" asChild>
                    <a href={getJaegerTraceUrl(log.trace_id)!} target="_blank" rel="noreferrer">
                      Xem trace trên Jaeger
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </Button>
                )}
                {onAskAssistant && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="w-fit gap-1.5"
                    onClick={() => {
                      onAskAssistant(log);
                      onOpenChange(false);
                    }}
                  >
                    <Bot className="h-3.5 w-3.5" />
                    Hỏi AI về log này
                  </Button>
                )}
              </div>
            )}

            {log.stack_trace && (
              <pre className="max-h-64 overflow-auto rounded bg-muted p-3 text-xs">{log.stack_trace}</pre>
            )}

            {log.metadata && Object.keys(log.metadata).length > 0 && (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
                {Object.entries(log.metadata).map(([k, v]) => (
                  <div key={k} className="flex gap-1">
                    <dt className="font-medium text-muted-foreground">{k}:</dt>
                    <dd className="truncate font-mono">{String(v)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
