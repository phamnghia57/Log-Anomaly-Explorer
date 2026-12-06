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

    const root = section.current;
    if (!root) return;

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
    const observeTargets = () => {
      const targets = root.querySelectorAll<HTMLElement>(
        '[role="tabpanel"][data-state="active"] [data-cluster-history-id]',
      );
      targets.forEach((target) => observer.observe(target));
      return targets.length > 0;
    };

    // The active tab can be committed before its content has mounted.
    const mountObserver = new MutationObserver(() => {
      if (observeTargets()) mountObserver.disconnect();
    });
    if (!observeTargets()) mountObserver.observe(root, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["data-state"],
    });
    return () => {
      observing = false;
      mountObserver.disconnect();
      observer.disconnect();
    };
  }, [section, view, clusters, isLoading]);

  return visible.view === view && !isLoading ? visible.ids : noVisibleIds;
}
