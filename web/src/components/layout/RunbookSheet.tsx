import { lazy, Suspense } from "react";
import { ExternalLink, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

const RUNBOOK_SOURCE = "https://github.com/phamnghia57/Log-Anomaly-Explorer/blob/main/docs/task/runbook.md";
const RunbookContent = lazy(() => import("./RunbookContent").catch(() => ({
  default: () => <p role="alert">Không tải được tài liệu. Bạn có thể đọc bản nguồn trên GitHub.</p>,
})));

export function RunbookSheet({ open, onOpenChange, restoreFocus }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  restoreFocus: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className="gap-0 data-[side=right]:w-full sm:data-[side=right]:max-w-3xl"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <SheetHeader className="flex-row items-center gap-2 border-b">
          <div className="mr-auto min-w-0">
            <SheetTitle>Runbook/Docs</SheetTitle>
            <SheetDescription className="sr-only">Tài liệu vận hành và điều tra sự cố.</SheetDescription>
          </div>
          <Button variant="outline" size="sm" asChild>
            <a href={RUNBOOK_SOURCE} target="_blank" rel="noopener noreferrer">
              Mở trên GitHub <ExternalLink aria-hidden="true" />
            </a>
          </Button>
          <SheetClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Đóng Runbook">
              <X aria-hidden="true" />
            </Button>
          </SheetClose>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
          <Suspense fallback={<p role="status" className="text-muted-foreground">Đang tải Runbook…</p>}>
            <RunbookContent sourceUrl={RUNBOOK_SOURCE} />
          </Suspense>
        </div>
      </SheetContent>
    </Sheet>
  );
}
