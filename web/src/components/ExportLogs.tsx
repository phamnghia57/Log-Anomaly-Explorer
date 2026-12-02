import type { StructuredLog } from "@/lib/api";

export function ExportLogs({ logs, total }: { logs: StructuredLog[]; total: number }) {
  function download() {
    const blob = new Blob([JSON.stringify(logs, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = "logs.json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <div className="flex flex-wrap items-center gap-3 text-sm"><button type="button" className="rounded-md border px-3 py-1 hover:bg-accent" disabled={!logs.length} onClick={download}>Xu?t log ?ang hi?n th? (JSON)</button>{total > logs.length && <span className="text-muted-foreground">Ch? xu?t {logs.length} trong {total} k?t qu? ?? t?i.</span>}</div>;
}
