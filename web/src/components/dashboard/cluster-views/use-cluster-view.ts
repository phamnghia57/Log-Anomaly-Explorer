import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import type { ClusterView } from "./types";

const STORAGE_KEY = "lae-dashboard-cluster-view";

function isClusterView(value: string | null): value is ClusterView {
  return value === "card" || value === "table" || value === "heatmap" || value === "radar";
}

function storedView(): ClusterView {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (isClusterView(saved)) return saved;
  } catch {
    // URL vẫn hoạt động khi trình duyệt chặn localStorage.
  }
  return "card";
}

export function useClusterView() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("view");
  const view = isClusterView(requested) ? requested : storedView();

  useEffect(() => {
    if (requested !== view) {
      const next = new URLSearchParams(params);
      next.set("view", view);
      setParams(next, { replace: true, preventScrollReset: true });
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, view);
    } catch {
      // Tham số trên URL luôn được ưu tiên cho chế độ đang xem.
    }
  }, [params, requested, setParams, view]);

  function selectView(nextView: string) {
    if (!isClusterView(nextView) || nextView === view) return;
    const next = new URLSearchParams(params);
    next.set("view", nextView);
    setParams(next, { preventScrollReset: true });
  }

  return { view, selectView };
}
