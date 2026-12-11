import { useMemo } from "react";
import type { ClusterRecord } from "@/lib/api";
import { serviceOf } from "@/components/dashboard/facet-filters";
import { cn } from "@/lib/utils";

export function ServiceFacets({
  clusters, counts, value, onChange,
}: {
  clusters?: ClusterRecord[];
  counts?: Record<string, number>;
  value: string | "all";
  onChange: (service: string | "all") => void;
}) {
  const { services, byService, total } = useMemo(() => {
    const byService = new Map(Object.entries(counts ?? {}));
    for (const c of clusters ?? []) {
      const service = serviceOf(c);
      byService.set(service, (byService.get(service) ?? 0) + 1);
    }
    const names = [...byService.keys()].filter((s) => s !== "all");
    // Giu lai service DANG CHON du so dem ve 0 sau khi cross-filter theo
    // status: neu khong no bien mat khoi danh sach va nguoi dung bi ket,
    // khong con nut nao de bo chon.
    if (value !== "all" && !names.includes(value)) names.push(value);
    names.sort();
    return { services: names, byService, total: [...byService.values()].reduce((sum, count) => sum + count, 0) };
  }, [clusters, counts, value]);

  if (services.length === 0) return null;

  return (
    <nav className="space-y-1" aria-label="Lọc theo service">
      <p className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Service
      </p>
      {["all", ...services].map((service) => (
        <button
          key={service}
          type="button"
          onClick={() => onChange(service as string | "all")}
          className={cn(
            "flex w-full items-center justify-between rounded-md px-2 py-1.5 text-sm transition-colors",
            value === service
              ? "bg-accent font-medium text-accent-foreground"
              : "text-muted-foreground hover:bg-accent/50",
          )}
        >
          <span className="truncate">{service === "all" ? "Tất cả" : service}</span>
          <span className="tabular-nums">{service === "all" ? total : (byService.get(service) ?? 0)}</span>
        </button>
      ))}
    </nav>
  );
}
