import { Suspense, lazy, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { SearchParams } from "@/lib/api";
import { useSearchLogs, useSearchAggregations } from "@/lib/queries";
import { AppShell } from "@/components/layout/AppShell";
import { SearchForm, type SearchFormValues } from "@/components/SearchForm";
import { LogTable } from "@/components/LogTable";
import { ExportLogs } from "@/components/ExportLogs";
import { SavedSearch } from "@/components/SavedSearch";
import { Skeleton } from "@/components/ui/skeleton";

// Keep ECharts out of the initial bundle; load it only when search aggregates are displayed.
const SearchAggregationsChart = lazy(() =>
  import("@/components/SearchAggregationsChart").then((module) => ({
    default: module.SearchAggregationsChart,
  })),
);

function uniqueSuggestions(values: readonly (string | null | undefined)[]) {
  return [...new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value)))];
}

export function SearchPage() {
  const [urlParams, setUrlParams] = useSearchParams();
  const traceIdFromUrl = urlParams.get("trace_id") ?? undefined;

  const [params, setParams] = useState<SearchParams>({ trace_id: traceIdFromUrl });
  const [previousTraceId, setPreviousTraceId] = useState(traceIdFromUrl);
  if (traceIdFromUrl !== previousTraceId) {
    setPreviousTraceId(traceIdFromUrl);
    if ((params.trace_id || undefined) !== traceIdFromUrl) setParams({ trace_id: traceIdFromUrl });
  }

  // The datetime-local field and saved searches store browser-local time.
  const from = params.from ? new Date(params.from) : null;
  const queryParams = from && Number.isFinite(from.getTime()) ? { ...params, from: from.toISOString() } : params;
  const { data, isFetching, isError, error } = useSearchLogs(queryParams);
  const { data: aggregates, isError: aggregatesError } = useSearchAggregations(queryParams, Boolean(data));
  const logs = data?.results ?? [];
  const suggestions = {
    service: uniqueSuggestions([...(aggregates?.services.map(({ key }) => key) ?? []), ...logs.map((log) => log.service)]),
    trace_id: uniqueSuggestions(logs.map((log) => log.trace_id)),
    q: uniqueSuggestions(logs.map((log) => log.message.split(/\r?\n/, 1)[0].slice(0, 160))),
  };

  const runSearch = (values: SearchFormValues) => {
    setParams(values);
    setUrlParams(values.trace_id ? { trace_id: values.trace_id } : {});
  };

  return (
    <AppShell title="Search log">
      <div className="space-y-6">
        <div className="rounded-xl border bg-card p-4">
          <SavedSearch params={params} onLoad={runSearch} />
          <SearchForm key={JSON.stringify(params)} defaultValues={params} onSubmit={runSearch} suggestions={suggestions} />
        </div>

        {isError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error instanceof Error ? error.message : "Tìm kiếm thất bại."}
          </div>
        )}

        {isFetching && (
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
                    <button type="button" key={item.key} onClick={() => setParams({ ...params, level: item.key })}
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
                    <button type="button" key={item.key} onClick={() => setParams({ ...params, service: item.key })}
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

        {!isFetching && data && (
          <>
            <ExportLogs logs={data.results} total={data.total} />
            <p role="status" className="text-xs text-muted-foreground">{data.total} kết quả</p>
            <LogTable logs={data.results} onTraceClick={(traceId) => setUrlParams({ trace_id: traceId })} />
          </>
        )}

      </div>
    </AppShell>
  );
}
