import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ClusterViewPagination({ page, pageCount, onPageChange }: {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
}) {
  if (pageCount <= 1) return null;
  return (
    <nav className="flex items-center justify-end gap-2" aria-label="Phân trang cụm">
      <span className="text-xs text-muted-foreground" aria-live="polite">Trang {page + 1}/{pageCount}</span>
      <Button type="button" variant="outline" size="icon-sm" aria-label="Trang trước"
        disabled={page === 0} onClick={() => onPageChange(page - 1)}>
        <ChevronLeft aria-hidden="true" />
      </Button>
      <Button type="button" variant="outline" size="icon-sm" aria-label="Trang sau"
        disabled={page + 1 === pageCount} onClick={() => onPageChange(page + 1)}>
        <ChevronRight aria-hidden="true" />
      </Button>
    </nav>
  );
}
