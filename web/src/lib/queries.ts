import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { useRef } from "react";
import {
  type SearchParams,
  type ClusterRecord,
  type IncidentAction,
  type TriageParams,
  getAssistantConversation,
  getCluster,
  getClusterHistory,
  getIncidentEvidence,
  getClusteringHeartbeat,
  listAssignmentNotifications,
  listClusters,
  listClusterTriage,
  listIncidentEpisodes,
  searchLogs,
  searchAggregations,
  getSystemHealth,
  updateIncident,
} from "./api";
import { ApiError } from "./api-base";

export function useClusters(since?: string, refetchIntervalMs: number | false = 30_000) {
  // Khong loc `status` o day: Dashboard can danh sach DAY DU trong khoang
  // thoi gian de tinh dung so dem facet theo tung status (StatusFacets),
  // loc hien thi lam o phia component goi (client-side, du lieu nho).
  return useQuery({
    queryKey: ["clusters", since],
    queryFn: ({ signal }) => listClusters({ since }, signal),
    refetchInterval: refetchIntervalMs, // du lieu "song" - cum co the doi status/score giua cac lan clustering chay
  });
}

const ASSIGNMENT_QUERY_KEY = ["assignment-notifications"] as const;

export function useAssignmentNotifications(sessionId: string, offset: number) {
  return useQuery({
    queryKey: [...ASSIGNMENT_QUERY_KEY, sessionId, offset],
    queryFn: ({ signal }) => listAssignmentNotifications(offset, signal),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    // A page may disappear after a handover. Revalidate when returning to page one.
    staleTime: 0,
    retry: false,
  });
}

export const CLUSTER_TRIAGE_QUERY_KEY = ["cluster-triage"] as const;

export function useClusterTriagePage(params: TriageParams, enabled: boolean, refetchIntervalMs: number | false) {
  return useQuery({
    queryKey: [...CLUSTER_TRIAGE_QUERY_KEY, params],
    queryFn: ({ signal }) => listClusterTriage(params, signal),
    enabled,
    placeholderData: keepPreviousData,
    refetchInterval: enabled ? refetchIntervalMs : false,
  });
}

export function useClusteringHeartbeat(refetchIntervalMs: number | false) {
  return useQuery({
    queryKey: ["clustering-heartbeat"],
    queryFn: ({ signal }) => getClusteringHeartbeat(signal),
    refetchInterval: refetchIntervalMs,
    enabled: refetchIntervalMs !== false,
    retry: false,
  });
}

export function useCluster(clusterId: string | undefined, pageSize: number, maxLogs: number, refetchIntervalMs: number | false = false) {
  const snapshot = useRef<{ clusterId: string | undefined; ids: string } | undefined>(undefined);
  const queryClient = useQueryClient();
  return useInfiniteQuery({
    queryKey: ["cluster", clusterId, pageSize],
    initialPageParam: 0,
    queryFn: async ({ signal, pageParam }) => {
      const page = await getCluster(clusterId as string, { logsLimit: pageSize, logsOffset: pageParam }, signal);
      const ids = JSON.stringify(page.log_ids ?? []);
      if (pageParam === 0) snapshot.current = { clusterId, ids };
      else {
        const cached = queryClient.getQueryData<InfiniteData<ClusterRecord>>(["cluster", clusterId, pageSize]);
        const current = snapshot.current;
        const expected = current && current.clusterId === clusterId ? current.ids
          : cached?.pages[0] ? JSON.stringify(cached.pages[0].log_ids ?? []) : undefined;
        if (expected === undefined || expected !== ids) {
          throw new Error("Danh sách log đã thay đổi. Hãy làm mới để tải lại.");
        }
      }
      return page;
    },
    getNextPageParam: (lastPage, pages) => {
      const offset = pages.length * pageSize;
      return offset < Math.min(lastPage.logs_total ?? 0, maxLogs) ? offset : undefined;
    },
    enabled: Boolean(clusterId),
    refetchInterval: refetchIntervalMs,
  });
}

export const CLUSTER_HISTORY_QUERY_KEY = ["cluster-history"] as const;

export function clusterHistoryOptions(clusterId: string | undefined) {
  return {
    queryKey: [...CLUSTER_HISTORY_QUERY_KEY, clusterId],
    queryFn: ({ signal }: { signal: AbortSignal }) => getClusterHistory(clusterId as string, signal),
    enabled: Boolean(clusterId),
  };
}

export function useClusterHistory(clusterId: string | undefined, refetchIntervalMs: number | false = false) {
  return useQuery({ ...clusterHistoryOptions(clusterId), refetchInterval: refetchIntervalMs });
}

export function useIncidentEpisodes(clusterId: string, before: number | null, enabled: boolean, refreshMs: number | false) {
  return useQuery({
    queryKey: ["incident-episodes", clusterId, before],
    queryFn: ({ signal }) => listIncidentEpisodes(clusterId, before, signal),
    enabled,
    refetchInterval: enabled ? refreshMs : false,
  });
}

export function useIncidentEvidence(clusterId: string, episodeId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["incident-evidence", clusterId, episodeId],
    queryFn: ({ signal }) => getIncidentEvidence(clusterId, episodeId, signal),
    enabled,
  });
}

export function useUpdateIncident(clusterId: string) {
  const queryClient = useQueryClient();
  const queryKey = ["cluster", clusterId];
  return useMutation({
    mutationFn: (change: IncidentAction) => updateIncident(clusterId, change),
    onSuccess: async (incident) => {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueriesData<InfiniteData<ClusterRecord>>({ queryKey }, (data) =>
        data ? { ...data, pages: data.pages.map((cluster) => ({ ...cluster, incident })) } : data,
      );
      void queryClient.invalidateQueries({ queryKey: ASSIGNMENT_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: CLUSTER_TRIAGE_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["incident-episodes", clusterId] });
      void queryClient.invalidateQueries({ queryKey: ["incident-evidence", clusterId] });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey });
        void queryClient.invalidateQueries({ queryKey: ASSIGNMENT_QUERY_KEY });
        void queryClient.invalidateQueries({ queryKey: CLUSTER_TRIAGE_QUERY_KEY });
        void queryClient.invalidateQueries({ queryKey: ["incident-episodes", clusterId] });
      }
    },
  });
}

export function useSearchLogs(params: SearchParams) {
  return useQuery({
    queryKey: ["search", params],
    queryFn: ({ signal }) => searchLogs(params, signal),
  });
}

export function useSearchAggregations(params: SearchParams, enabled: boolean) {
  return useQuery({
    queryKey: ["search-aggregations", params],
    queryFn: ({ signal }) => searchAggregations(params, signal),
    enabled,
  });
}

export const SYSTEM_HEALTH_QUERY_KEY = ["system-health"] as const;

export function useSystemHealth() {
  return useQuery({
    queryKey: SYSTEM_HEALTH_QUERY_KEY,
    queryFn: ({ signal }) => getSystemHealth(signal),
    refetchInterval: 15_000,
    retry: false,
  });
}

export function assistantConversationKey(clusterId: string, episodeId?: string) {
  return ["assistant-conversation", clusterId, episodeId === undefined ? "cluster" : "episode", episodeId] as const;
}

export function useAssistantConversation(clusterId: string, episodeId?: string) {
  return useQuery({
    queryKey: assistantConversationKey(clusterId, episodeId),
    queryFn: ({ signal }) => getAssistantConversation(clusterId, signal, episodeId),
    refetchOnMount: "always",
  });
}
