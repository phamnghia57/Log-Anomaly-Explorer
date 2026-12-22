import { Suspense, lazy, useEffect } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { format } from "date-fns";
import { useSearchLogs, useSearchAggregations } from "@/lib/queries";
import { AppShell } from "@/components/layout/AppShell";
import { SearchForm, type SearchFormValues } from "@/components/SearchForm";
import { LogTable } from "@/components/LogTable";
import { ExportLogs } from "@/components/ExportLogs";
import { SavedSearch } from "@/components/SavedSearch";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

// Keep ECharts out of the initial bundle; load it only when search aggregates are displayed.
const SearchAggregationsChart = lazy(() =>
  import("@/components/SearchAggregationsChart").then((module) => ({
    default: module.SearchAggregationsChart,
  })),
);

const PAGE_SIZE = 100;
// OpenSearch tu choi from + size vuot index.max_result_window (mac dinh 10000).
const MAX_RESULTS = 10_000;
const FILTER_KEYS = ["service", "trace_id", "level", "q", "from", "to"] as const;
const LEVELS = ["DEBUG", "INFO", "WARN", "ERROR", "FATAL"];

function readFilters(url: URLSearchParams): SearchFormValues {
  const filters = Object.fromEntries(
    FILTER_KEYS.map((key) => [key, url.get(key)]).filter(([, value]) => value),
  );
  // Link sua tay voi level la se bi API tra 422.
  if (!LEVELS.includes(filters.level)) delete filters.level;
  return filters;
}

function uniqueSuggestions(values: readonly (string | null | undefined)[]) {
  return [...new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value)))];
}

function dateForSearch(value: string | undefined) {
  if (!value) return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp) : undefined;
}

export function SearchPage() {
  const location = useLocation();
  const [urlParams, setUrlParams] = useSearchParams();
  useEffect(() => {
    if ((location.state as { focusSearch?: boolean } | null)?.focusSearch) {
      const input = document.getElementById("q");
      if (input instanceof HTMLInputElement) input.focus();
    }
  }, [location.key, location.state]);
  // URL la nguon duy nhat cua bo loc va trang: tai lai, chia se link va nut Back deu giu nguyen.
  const params = readFilters(urlParams);
  const page = Math.min(Math.max(Math.trunc(Number(urlParams.get("page"))) || 1, 1), MAX_RESULTS / PAGE_SIZE);

  // The datetime-local field and saved searches store browser-local time.
  const from = dateForSearch(params.from);
  const to = dateForSearch(params.to);
  const queryParams = { ...params, ...(from && { from: from.toISOString() }), ...(to && { to: to.toISOString() }) };
  const formValues = {
    ...params,
    from: from && format(from, "yyyy-MM-dd'T'HH:mm:ss.SSS"),
    to: to && format(to, "yyyy-MM-dd'T'HH:mm:ss.SSS"),
  };
  const { data, isLoading, isError, error } = useSearchLogs({
    ...queryParams, limit: String(PAGE_SIZE), offset: String((page - 1) * PAGE_SIZE),
  });
  const pageCount = Math.max(1, Math.ceil(Math.min(data?.total ?? 0, MAX_RESULTS) / PAGE_SIZE));
  const { data: aggregates, isError: aggregatesError } = useSearchAggregations(queryParams, Boolean(data));
  const logs = data?.results ?? [];
  const suggestions = {
    service: uniqueSuggestions([...(aggregates?.services.map(({ key }) => key) ?? []), ...logs.map((log) => log.service)]),
    trace_id: uniqueSuggestions(logs.map((log) => log.trace_id)),
    q: uniqueSuggestions(logs.map((log) => log.message.split(/\r?\n/, 1)[0].slice(0, 160))),
  };

  const runSearch = (values: SearchFormValues) => {
    const next = new URLSearchParams();
    for (const key of FILTER_KEYS) {
      if (values[key]) next.set(key, values[key]);
    }
    setUrlParams(next);
  };
  const goToPage = (target: number) => setUrlParams((current) => {
    const next = new URLSearchParams(current);
    if (target > 1) next.set("page", String(target));
    else next.delete("page");
    return next;
  });

  return (
    <AppShell title="Search log">
      <div className="space-y-6">
        <div className="rounded-xl border bg-card p-4">
          <SavedSearch params={params} onLoad={runSearch} />
          <SearchForm key={JSON.stringify(params)} defaultValues={formValues} onSubmit={runSearch} suggestions={suggestions} />
        </div>

        {isError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error instanceof Error ? error.message : "Tìm kiếm thất bại."}
          </div>
        )}

        {isLoading && (
          <div className="space-y-2" role="status" aria-label="Đang tải kết quả tìm kiếm">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        )}

        {aggregates && (
          <section className="rounded-xl border bg-card p-4" aria-label="Phân bố log theo thời gian">
            <h2 className="mb-3 text-sm font-semibold">Phân bố log theo thời gian</h2>
            <Suspense fallback={<Skeleton className="h-[280px] w-full" />}>
              <SearchAggregationsChart data={aggregates} />
            </Suspense>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <h3 className="mb-2 text-xs font-medium text-muted-foreground">Level (chọn để lọc)</h3>
                <div className="flex flex-wrap gap-2">
                  {aggregates.levels.map((item) => (
                    <button type="button" key={item.key} onClick={() => runSearch({ ...params, level: item.key })}
                      className="rounded-md border px-2 py-1 text-xs hover:bg-accent" aria-label={`Lọc level ${item.key}`}>
                      {item.key}: {item.count}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <h3 className="mb-2 text-xs font-medium text-muted-foreground">Service (chọn để lọc)</h3>
                <div className="flex flex-wrap gap-2">
                  {aggregates.services.map((item) => (
                    <button type="button" key={item.key} onClick={() => runSearch({ ...params, service: item.key })}
                      className="rounded-md border px-2 py-1 text-xs hover:bg-accent" aria-label={`Lọc service ${item.key}`}>
                      {item.key}: {item.count}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}
        {aggregatesError && (
          <p role="alert" className="text-sm text-destructive">Không tải được histogram/facets.</p>
        )}

        {data && (
          <>
            <ExportLogs logs={data.results} total={data.total} />
            <p role="status" className="text-xs text-muted-foreground">{data.total} kết quả</p>
            <LogTable logs={data.results} onTraceClick={(traceId) => setUrlParams({ trace_id: traceId })} />
            {(page > 1 || pageCount > 1) && (
              <nav aria-label="Phân trang kết quả" className="flex flex-wrap items-center justify-center gap-3 text-sm">
                <Button variant="outline" size="sm" disabled={page <= 1}
                  onClick={() => goToPage(Math.min(page - 1, pageCount))}>Trang trước</Button>
                <span>Trang {page} / {pageCount}</span>
                <Button variant="outline" size="sm" disabled={page >= pageCount}
                  onClick={() => goToPage(page + 1)}>Trang sau</Button>
              </nav>
            )}
            {data.total > MAX_RESULTS && (
              <p className="text-center text-xs text-muted-foreground">
                Chỉ xem được {MAX_RESULTS} log mới nhất — thu hẹp bộ lọc nếu cần xem phần còn lại.
              </p>
            )}
          </>
        )}

      </div>
    </AppShell>
  );
}
