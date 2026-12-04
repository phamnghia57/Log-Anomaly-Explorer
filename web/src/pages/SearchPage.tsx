import { Suspense, lazy, useEffect, useState } from "react";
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

const PAGE_SIZE = 50;
const SEARCH_FIELDS = ["service", "trace_id", "level", "q", "from"] as const;
const LEVELS = ["", "DEBUG", "INFO", "WARN", "ERROR", "FATAL"];

function readSearchParams(url: URLSearchParams): SearchFormValues {
  const values: SearchFormValues = {};
  for (const key of SEARCH_FIELDS) {
    const value = url.get(key);
    if (!value) continue;
    if (key === "level") {
      if (LEVELS.includes(value)) values.level = value as SearchFormValues["level"];
    } else {
      values[key] = value;
    }
  }
  return values;
}

function writeSearchParams(values: SearchFormValues): URLSearchParams {
  const url = new URLSearchParams({ searched: "1" });
  for (const key of SEARCH_FIELDS) {
    if (values[key]) url.set(key, values[key]);
  }
  return url;
}

export function SearchPage() {
  const [urlParams, setUrlParams] = useSearchParams();
  const [params, setParams] = useState<SearchParams>(() => readSearchParams(urlParams));
  const [hasSearched, setHasSearched] = useState(() => urlParams.has("searched") || SEARCH_FIELDS.some((key) => urlParams.has(key)));
  const [page, setPage] = useState(0);

  useEffect(() => {
    setParams(readSearchParams(urlParams));
    setHasSearched(urlParams.has("searched") || SEARCH_FIELDS.some((key) => urlParams.has(key)));
    setPage(0);
  }, [urlParams]);

  const { data, isFetching, isError, error } = useSearchLogs(
    { ...params, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) }, hasSearched,
  );
  const { data: aggregates, isError: aggregatesError } = useSearchAggregations(params, hasSearched && Boolean(data));

  const runSearch = (values: SearchFormValues) => {
    setParams(values);
    setPage(0);
    setHasSearched(true);
    setUrlParams(writeSearchParams(values));
  };

  return (
    <AppShell title="Search log">
      <div className="space-y-6">
        <div className="rounded-xl border bg-card p-4">
          <SavedSearch params={params} onLoad={runSearch} />
          <SearchForm key={JSON.stringify(params)} defaultValues={params} onSubmit={runSearch} />
        </div>

        {isError && (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error instanceof Error ? error.message : "Tìm kiếm thất bại."}
            {page > 0 && (
              <button type="button" className="ml-3 underline" onClick={() => setPage((p) => p - 1)}>
                Quay lại trang trước
              </button>
            )}
          </div>
        )}

        {isFetching && !data && (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        )}

        {isFetching && data && <p role="status" className="text-sm text-muted-foreground">Đang cập nhật kết quả…</p>}

        {aggregates && hasSearched && (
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
        {aggregatesError && hasSearched && (
          <p role="alert" className="text-sm text-destructive">Không tải được histogram/facets.</p>
        )}

        {data && !isError && (
          <>
            <ExportLogs logs={data.results} total={data.total} />
            <p className="text-xs text-muted-foreground">{data.total} kết quả</p>
            {data.results.length === 0 && (
              <p role="status" className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
                Không có log nào trong trang này. Hãy thử điều chỉnh bộ lọc hoặc quay lại trang trước.
              </p>
            )}
            <LogTable logs={data.results} onTraceClick={(traceId) => setUrlParams({ trace_id: traceId })} />
            {(page > 0 || data.total > PAGE_SIZE) && (
              <nav aria-label="Phân trang kết quả" className="flex items-center gap-3 text-sm">
                <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Trang trước</button>
                <span>Trang {page + 1} / {Math.max(1, Math.ceil(data.total / PAGE_SIZE))}</span>
                <button type="button" disabled={(page + 1) * PAGE_SIZE >= data.total} onClick={() => setPage((p) => p + 1)}>Trang sau</button>
              </nav>
            )}
          </>
        )}

        {!hasSearched && !isFetching && (
          <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
            Nhập điều kiện rồi bấm Tìm kiếm — mặc định không có từ khoá sẽ trả về log 24h gần nhất.
          </div>
        )}
      </div>
    </AppShell>
  );
}
