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

export function SearchPage() {
  const [urlParams, setUrlParams] = useSearchParams();
  const traceIdFromUrl = urlParams.get("trace_id") ?? undefined;

  const [params, setParams] = useState<SearchParams>({ trace_id: traceIdFromUrl });
  const [hasSearched, setHasSearched] = useState(Boolean(traceIdFromUrl));
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (traceIdFromUrl) {
      setParams((previous) => previous.trace_id === traceIdFromUrl ? previous : { trace_id: traceIdFromUrl });
      setHasSearched(true);
      setPage(0);
    }
  }, [traceIdFromUrl]);

  const { data, isFetching, isError, error } = useSearchLogs(
    { ...params, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) }, hasSearched,
  );
  const { data: aggregates, isError: aggregatesError } = useSearchAggregations(params, hasSearched && Boolean(data));

  const runSearch = (values: SearchFormValues) => {
    setParams(values);
    setPage(0);
    setHasSearched(true);
    setUrlParams(values.trace_id ? { trace_id: values.trace_id } : {});
  };

  return (
    <AppShell title="Search log">
      <div className="space-y-6">
        <div className="rounded-xl border bg-card p-4">
          {/* key = traceIdFromUrl: remount form de dong bo lai input khi trace_id
              tren URL doi (vd. bam trace trong ket qua search ngay tren trang nay) -
              react-hook-form chi ap dung defaultValues luc mount, khong tu dong
              cap nhat khi props doi neu khong co key. */}
          <SavedSearch params={params} onLoad={runSearch} />
          <SearchForm key={JSON.stringify(params)} defaultValues={{ ...params, trace_id: traceIdFromUrl ?? params.trace_id }} onSubmit={runSearch} />
        </div>

        {isError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error instanceof Error ? error.message : "Tìm kiếm thất bại."}
          </div>
        )}

        {isFetching && (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        )}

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
                    <button type="button" key={item.key} onClick={() => { setParams({ ...params, level: item.key }); setPage(0); }}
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
                    <button type="button" key={item.key} onClick={() => { setParams({ ...params, service: item.key }); setPage(0); }}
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

        {!isFetching && data && (
          <>
            <ExportLogs logs={data.results} total={data.total} />
            <p className="text-xs text-muted-foreground">{data.total} kết quả</p>
            <LogTable logs={data.results} onTraceClick={(traceId) => setUrlParams({ trace_id: traceId })} />
            {data.total > PAGE_SIZE && (
              <nav aria-label="Phân trang kết quả" className="flex items-center gap-3 text-sm">
                <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Trang trước</button>
                <span>Trang {page + 1} / {Math.ceil(data.total / PAGE_SIZE)}</span>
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
