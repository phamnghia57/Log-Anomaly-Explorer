import { useEffect, useState, type RefObject } from "react";
import type { ClusterRecord } from "@/lib/api";
import type { ClusterView } from "./types";

const noVisibleIds: readonly string[] = [];

export function useVisibleHistoryIds(section: RefObject<HTMLElement | null>, view: ClusterView,
  clusters: readonly ClusterRecord[], isLoading: boolean) {
  const [visible, setVisible] = useState({ view, ids: noVisibleIds });
  if (visible.view !== view) setVisible({ view, ids: noVisibleIds });

  useEffect(() => {
    if (isLoading || !clusters.length || (view !== "card" && view !== "table")
        || typeof IntersectionObserver === "undefined") return;

    const targets = section.current?.querySelectorAll<HTMLElement>(
      '[role="tabpanel"][data-state="active"] [data-cluster-history-id]',
    );
    if (!targets?.length) return;

    const ids = new Set<string>();
    let observing = true;
    const observer = new IntersectionObserver((entries) => {
      if (!observing) return;
      for (const { target, isIntersecting } of entries) {
        const id = (target as HTMLElement).dataset.clusterHistoryId;
        if (id === undefined) continue;
        if (isIntersecting) ids.add(id);
        else ids.delete(id);
      }
      const next = [...ids].sort();
      setVisible((current) => current.view === view && next.length === current.ids.length
        && next.every((id, index) => id === current.ids[index]) ? current : { view, ids: next });
    });
    targets.forEach((target) => observer.observe(target));
    return () => {
      observing = false;
      observer.disconnect();
    };
  }, [section, view, clusters, isLoading]);

  return visible.view === view && !isLoading ? visible.ids : noVisibleIds;
}
