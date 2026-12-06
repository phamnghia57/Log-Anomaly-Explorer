import { lazy, Suspense } from "react";
import { ExternalLink, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const RUNBOOK_SOURCE = "https://github.com/phamnghia57/Log-Anomaly-Explorer/blob/main/docs/task/runbook.md";
const RunbookContent = lazy(() => import("./RunbookContent").catch(() => ({
  default: () => <p role="alert">Không tải được tài liệu. Bạn có thể đọc bản nguồn trên GitHub.</p>,
})));

export function RunbookDialog({ open, onOpenChange, restoreFocus }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  restoreFocus: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex h-dvh max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:h-[calc(100dvh-3rem)] sm:max-h-[52rem] sm:w-[calc(100%-3rem)] sm:max-w-4xl sm:rounded-xl"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader className="shrink-0 flex-row items-center gap-2 border-b p-4">
          <div className="mr-auto min-w-0">
            <DialogTitle>Runbook/Docs</DialogTitle>
            <DialogDescription className="sr-only">Tài liệu vận hành và điều tra sự cố.</DialogDescription>
          </div>
          <Button variant="outline" size="sm" asChild>
            <a href={RUNBOOK_SOURCE} target="_blank" rel="noopener noreferrer">
              Mở trên GitHub <ExternalLink aria-hidden="true" />
            </a>
          </Button>
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Đóng Runbook">
              <X aria-hidden="true" />
            </Button>
          </DialogClose>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
          <Suspense fallback={<p role="status" className="text-muted-foreground">Đang tải Runbook…</p>}>
            <RunbookContent sourceUrl={RUNBOOK_SOURCE} />
          </Suspense>
        </div>
      </DialogContent>
    </Dialog>
  );
}
