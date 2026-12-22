// Client cho Query & Incident API (query-api, Nghia). Hop dong du lieu xem
// docs/architect/contracts/api-contract.md, log-schema.json, cluster-record.schema.json.
//
// Frontend (web/, deploy Vercel) va backend (query-api, deploy rieng - xem
// docs/task/deployment.md) la 2 noi deploy khac nhau, nen base URL luon cau
// hinh qua bien moi truong (VITE_API_BASE_URL), khong hardcode.

import {
  authGeneration, clearRejectedSession, clearSession, getSession, loginSession, refreshSession,
  SESSION_EXPIRED_MESSAGE, useAuthStore,
} from "./auth";
import { API_BASE_URL, ApiError } from "./api-base";
export { API_BASE_URL, ApiError } from "./api-base";


// Jaeger UI (xem docker-compose.yml muc "jaeger") - rong = khong hien lien
// ket trace (vd. moi truong chua trien khai Jaeger).
const JAEGER_URL = (import.meta.env.VITE_JAEGER_URL as string | undefined)?.replace(/\/$/, "");

// trace_id trong log-schema.json la hex 32 ky tu (128-bit, dung chuan
// W3C Trace Context) - dung duoc thang lam duong dan /trace/{id} cua Jaeger
// UI ma khong can chuyen dinh dang.
export function getJaegerTraceUrl(traceId: string): string | null {
  if (!JAEGER_URL || !traceId) return null;
  return `${JAEGER_URL}/trace/${encodeURIComponent(traceId)}`;
}

declare const __GIT_SHA__: string;

export const WEB_GIT_SHA = typeof __GIT_SHA__ === "string" ? __GIT_SHA__ : "dev";

export function getDeployMismatch(webSha: string, apiSha: string | undefined): string | null {
  if (!apiSha || apiSha === "unknown" || webSha === "dev") return null;
  const api = apiSha.slice(0, 7);
  return api === webSha.slice(0, 7) ? null : api;
}

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR" | "FATAL";

// StructuredLog - docs/architect/contracts/log-schema.json
export interface StructuredLog {
  log_id?: string;
  timestamp: string;
  level: LogLevel;
  service: string;
  trace_id: string;
  span_id: string;
  request_id?: string;
  message: string;
  stack_trace?: string | null;
  metadata?: Record<string, unknown>;
}

export type ClusterStatus = "normal" | "anomalous" | "alerted";
export type IncidentDisposition = "confirmed_incident" | "false_positive";

export interface AssignmentEvent {
  action: "assign" | "reassign" | "unassign" | "acknowledge";
  actor: string;
  from_user: string | null;
  to_user: string | null;
  at: string;
  reason: string | null;
}

export interface IncidentEpisode {
  assignment_history?: AssignmentEvent[];
  episode_id: string;
  episode?: number;
  status: "open" | "acknowledged" | "resolved";
  window_from: string;
  window_to: string;
  detected_at?: string;
  revision?: number;
  assigned_to?: string | null;
  assigned_by?: string | null;
  assigned_at?: string | null;
  acknowledged_at?: string | null;
  acknowledged_by?: string | null;
  resolved_at?: string;
  resolved_by?: string;
  disposition?: IncidentDisposition;
  note?: string;
}

export interface IncidentEpisodePage {
  current: IncidentEpisode;
  history: IncidentEpisode[];
  next_before: number | null;
}

export interface EpisodeEvidence {
  window_from: string;
  window_to: string;
  logs: StructuredLog[];
  missing_logs: number;
  traces: { trace_id: string; status: "available" | "not_found" | "unavailable" | "unconfigured" }[];
  incomplete: boolean;
  truncated: boolean;
}

export type IncidentAction = { episode_id: string } & (
  | { action: "assign"; assigned_to: string; expected_revision: number }
  | { action: "reassign"; assigned_to: string; reason: string; expected_revision: number }
  | { action: "unassign"; reason: string; expected_revision: number }
  | { action: "acknowledge"; expected_revision?: number }
  | { action: "resolve"; expected_revision?: number; disposition: IncidentDisposition; note: string;
      window_from: string; window_to: string }
);

// ClusterRecord - docs/architect/contracts/cluster-record.schema.json
// (+ "logs" duoc query-api dien them o GET /clusters/{id}, xem api-contract.md)
export interface ClusterRecord {
  cluster_id: string;
  service?: string;
  signature?: string;
  score: number;
  log_ids?: string[];
  trace_ids: string[];
  first_seen: string;
  last_seen: string;
  status: ClusterStatus;
  logs?: StructuredLog[];
  // Tong so log_ids cua cum, khong bi cat boi logs_limit - de biet con bao
  // nhieu log chua tai (GET /clusters/{id} phan trang `logs`).
  logs_total?: number;
  incident?: IncidentEpisode | null;
}

export type TriageMode = "needs_attention" | "resolved" | "all";
export type TriageSortField = "last_seen" | "score" | "logs";
export type TriageSort = { field: TriageSortField; direction: "asc" | "desc" };
export type IncidentHandling = Pick<IncidentEpisode,
  "episode_id" | "status" | "revision" | "assigned_to" | "assigned_by" | "assigned_at" |
  "acknowledged_by" | "acknowledged_at" | "resolved_by"> & { resolved_at?: string | null };

export type WorkFilter = "all" | "unassigned" | "pending" | "in_progress" | "mine" | "pending_mine";

export interface TriageParams {
  since: string;
  mode: TriageMode;
  work?: WorkFilter;
  assignee?: string;
  status?: ClusterStatus;
  service?: string;
  sort?: TriageSort;
  limit: number;
  offset: number;
}

export interface TriagePage {
  total: number;
  clusters: (ClusterRecord & { handling: IncidentHandling | null })[];
  detection_counts: Partial<Record<ClusterStatus, number>>;
  service_counts: Record<string, number>;
  incident_available: boolean;
  mode_counts?: Partial<Record<TriageMode, number>>;
  work_counts?: Partial<Record<WorkFilter, number>>;
}

export const loginAdmin = loginSession;

// Client chi nhan cac duong dan Query API, khong nhan URL tuy y/URL Jaeger.
type QueryPath = "/auth/profile" | "/search" | "/search/aggregations" | "/clusters" | `/clusters/${string}`
  | `/assistant/clusters/${string}/conversation` | `/assistant/clusters/${string}/conversation/messages`
  | `/assistant/clusters/${string}/feedback`;

// `consume` thay cho res.json() khi response khong phai JSON (vd. SSE cua
// POST .../messages) - dung chung toan bo phan xu ly auth/401/loi mang o duoi
// thay vi viet lai mot client thu hai.
async function queryJson<T>(path: QueryPath, params?: Record<string, string | undefined>, signal?: AbortSignal,
  payload?: Record<string, unknown>, method: "POST" | "PATCH" = "POST",
  consume?: (response: Response) => Promise<T>): Promise<T> {
  const url = new URL(`${API_BASE_URL}${path}`);
  const base = new URL(API_BASE_URL);
  // Khong cho dot-segment trong ID thoat ra endpoint/base path da cau hinh.
  if (url.origin !== base.origin || url.pathname !== `${base.pathname.replace(/\/$/, "")}${path}`) {
    throw new ApiError("Đường dẫn Query API không hợp lệ.", 400);
  }
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value) url.searchParams.set(key, value);
  }

  const generation = authGeneration();
  let session = getSession();
  if (!session) throw new ApiError(useAuthStore.getState().status === "expired"
    ? SESSION_EXPIRED_MESSAGE : "Vui lòng đăng nhập để xem dữ liệu.", 401);
  const sessionId = session.session_id;
  const checkSession = (candidateId: string) => {
    if (generation !== authGeneration() || getSession()?.session_id !== sessionId) {
      throw new ApiError(SESSION_EXPIRED_MESSAGE, 401);
    }
    if (candidateId !== sessionId) {
      clearSession("expired");
      throw new ApiError(SESSION_EXPIRED_MESSAGE, 401);
    }
  };
  if (Date.parse(session.expires_at) <= Date.now()) session = await refreshSession();
  let res!: Response;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) throw signal.reason;
    checkSession(session.session_id);
    try {
      res = await fetch(url.toString(), {
        headers: {
          Authorization: `Bearer ${session.token}`,
          ...(path === "/auth/profile" ? { "X-CSRF-Protection": "1" } : {}),
          ...(payload ? { "Content-Type": "application/json" } : {}),
          ...(consume ? { Accept: "text/event-stream" } : {}),
        },
        ...(payload ? { method, body: JSON.stringify(payload) } : {}),
        signal, cache: "no-store", credentials: "omit", redirect: "error",
      });
    } catch (cause) {
      if (signal?.aborted) throw cause;
      throw new ApiError("Không kết nối được tới API. Vui lòng thử lại.", 0);
    }
    checkSession(session.session_id);
    if (res.status !== 401) break;
    if (attempt === 0 && res.headers.get("X-Auth-Reason") === "access_expired") {
      const latest = getSession();
      session = latest && latest.token !== session.token ? latest : await refreshSession(true);
      continue;
    }
    await clearRejectedSession(session.token);
    throw new ApiError(SESSION_EXPIRED_MESSAGE, 401);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new ApiError(body || `API tra ve loi ${res.status}`, res.status);
  }
  const body = consume ? await consume(res) : await res.json() as T;
  // Request cu co the hoan tat sau logout/doi tai khoan; khong dua data do vao cache moi.
  checkSession(session.session_id);
  return body;
}

export interface Profile { username: string; display_name: string }

export function getProfile(signal?: AbortSignal) {
  return queryJson<Profile>("/auth/profile", undefined, signal);
}

export function updateProfile(displayName: string) {
  return queryJson<Profile>("/auth/profile", undefined, undefined, { display_name: displayName }, "PATCH");
}

export interface SearchParams {
  from?: string;
  to?: string;
  service?: string;
  trace_id?: string;
  level?: LogLevel | "";
  q?: string;
  [key: string]: string | undefined;
}

export function searchLogs(params: SearchParams, signal?: AbortSignal) {
  return queryJson<{ total: number; results: StructuredLog[] }>("/search", params, signal);
}

export interface SearchAggregations {
  histogram: Array<{ time: string; count: number }>;
  levels: Array<{ key: LogLevel; count: number }>;
  services: Array<{ key: string; count: number }>;
}

export function searchAggregations(params: SearchParams, signal?: AbortSignal) {
  return queryJson<SearchAggregations>("/search/aggregations", params, signal);
}

export type ServiceHealth = {
  name: string; ok: boolean; status: string; lastProcessedAt?: string;
  // Chi AI Assistant co: thoi diem goi Azure OpenAI that gan nhat (thanh cong
  // hay loi) - xem GET /assistant/health trong api-contract.md.
  lastCallAt?: string;
  version?: string;
};

// Cac service co /health rieng. Khi deploy Vercel, health URL can tro ve
// Caddy gateway HTTPS (xem deploy/Caddyfile), khong truy cap Docker host noi bo.
export const HEALTH_ENDPOINTS = [
  { name: "Query API", url: `${API_BASE_URL}/health` },
  { name: "Ingestion", url: import.meta.env.VITE_INGESTION_HEALTH_URL || `${API_BASE_URL}/ingestion/health` },
  { name: "Demo App", url: import.meta.env.VITE_DEMO_HEALTH_URL || `${API_BASE_URL}/demo/health` },
  // AI Assistant: khong phai service rieng ma la tinh nang trong query-api -
  // bao trang thai cau hinh + ket qua goi Azure OpenAI gan nhat (het quota,
  // bi chan vung...), thu ma /health cua query-api khong thay duoc.
  { name: "AI Assistant", url: `${API_BASE_URL}/assistant/health` },
  { name: "Clustering Worker", url: `${API_BASE_URL}/clustering/health` },
];

export async function getSystemHealth(signal?: AbortSignal): Promise<ServiceHealth[]> {
  return Promise.all(HEALTH_ENDPOINTS.map(async ({ name, url }) => {
    try {
      const response = await fetch(url, { signal, cache: "no-store" });
      const body = await response.json().catch(() => null) as {
        status?: string; last_processed_at?: string | null; reason?: string | null;
        last_call_at?: string | null; version?: string | null;
      } | null;
      return {
        name,
        ok: response.ok && body?.status === "ok",
        status: body?.reason ?? (response.ok ? body?.status ?? "unknown" : `HTTP ${response.status}`),
        ...(body?.last_processed_at ? { lastProcessedAt: body.last_processed_at } : {}),
        ...(body?.last_call_at ? { lastCallAt: body.last_call_at } : {}),
        ...(body?.version ? { version: body.version } : {}),
      };
    } catch {
      return { name, ok: false, status: "unreachable" };
    }
  }));
}

export async function getClusteringHeartbeat(signal?: AbortSignal): Promise<string | null> {
  const response = await fetch(`${API_BASE_URL}/clustering/health`, { signal, cache: "no-store" });
  const body = await response.json().catch(() => null) as { last_processed_at?: string | null } | null;
  return body?.last_processed_at ?? null;
}

export function listClusters(params: { status?: ClusterStatus | ""; since?: string }, signal?: AbortSignal) {
  return queryJson<{ total: number; clusters: ClusterRecord[] }>("/clusters", {
    status: params.status || undefined,
    since: params.since,
  }, signal);
}

export interface AssignmentNotification {
  cluster_id: string;
  episode_id: string;
  episode: number;
  revision: number;
  service: string;
  signature: string;
  assigned_by: string;
  assigned_at: string;
}

export const NOTIFICATION_PAGE_SIZE = 8;

export async function listAssignmentNotifications(offset: number, signal?: AbortSignal) {
  const result = await queryJson<{ total: number; items: AssignmentNotification[] }>(
    "/clusters/triage/notifications", { limit: String(NOTIFICATION_PAGE_SIZE), offset: String(offset) }, signal,
  );
  if (!Number.isSafeInteger(result?.total) || result.total < 0 || !Array.isArray(result.items)) {
    throw new ApiError("Không đọc được danh sách thông báo.", 502);
  }
  return result;
}

export function listAssignees(signal?: AbortSignal) {
  return queryJson<{ viewer: string; usernames: string[] }>("/clusters/triage/assignees", undefined, signal);
}

export function listClusterTriage(params: TriageParams, signal?: AbortSignal) {
  return queryJson<TriagePage>("/clusters/triage", {
    since: params.since, mode: params.mode, status: params.status, service: params.service,
    work: params.work, assignee: params.assignee,
    sort: params.sort?.field, direction: params.sort?.direction,
    limit: String(params.limit), offset: String(params.offset),
  }, signal);
}

export function updateIncident(clusterId: string, change: IncidentAction) {
  return queryJson<IncidentEpisode>(`/clusters/${encodeURIComponent(clusterId)}`, undefined, undefined, change, "PATCH");
}

export function listIncidentEpisodes(clusterId: string, before: number | null, signal?: AbortSignal) {
  return queryJson<IncidentEpisodePage>(`/clusters/${encodeURIComponent(clusterId)}/episodes`, {
    before: before === null ? undefined : String(before),
  }, signal);
}

export function getIncidentEvidence(clusterId: string, episodeId: string, signal?: AbortSignal) {
  return queryJson<EpisodeEvidence>(
    `/clusters/${encodeURIComponent(clusterId)}/episodes/${encodeURIComponent(episodeId)}/evidence`, undefined, signal,
  );
}

export function getCluster(clusterId: string, params?: { logsLimit?: number; logsOffset?: number }, signal?: AbortSignal) {
  return queryJson<ClusterRecord>(`/clusters/${encodeURIComponent(clusterId)}`, {
    logs_limit: params?.logsLimit?.toString(),
    logs_offset: params?.logsOffset?.toString(),
  }, signal);
}

// ClusterHistoryPoint - docs/architect/contracts/cluster-history-schema.json
// (xu huong anomaly score theo thoi gian cua 1 cum, khac ClusterRecord.score
// o tren - chi 1 diem hien tai). points co the rong: cum ton tai nhung
// clustering chua ghi history.
export interface ClusterHistoryPoint {
  cluster_id: string;
  score: number;
  status: ClusterStatus;
  recorded_at: string;
}

export function getClusterHistory(clusterId: string, signal?: AbortSignal) {
  return queryJson<{ cluster_id: string; points: ClusterHistoryPoint[] }>(
    `/clusters/${encodeURIComponent(clusterId)}/history`,
    undefined, signal,
  );
}

// AssistantMessage - docs/architect/contracts/assistant-conversation-schema.json.
// role="tool" chi xuat hien khi AI tu goi tool de dieu tra truoc khi tra loi -
// UI nen hien thi khac voi tin nhan user/assistant (vd. dong "dang tra cuu...").
export type AssistantRole = "user" | "assistant" | "tool";

export interface AssistantToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface AssistantMessage {
  role: AssistantRole;
  author?: Profile;
  content: string | null;
  created_at: string;
  tool_calls?: AssistantToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface AssistantConversation {
  cluster_id: string;
  episode_id?: string;
  messages: AssistantMessage[];
}

function validateConversation(body: AssistantConversation, clusterId: string, episodeId?: string): AssistantConversation {
  if (body?.cluster_id !== clusterId || body.episode_id !== episodeId || !Array.isArray(body.messages)) {
    throw new ApiError("Phản hồi không khớp với hội thoại đang yêu cầu.", 502);
  }
  return body;
}

export async function getAssistantConversation(clusterId: string, signal?: AbortSignal, episodeId?: string) {
  const body = await queryJson<AssistantConversation>(
    `/assistant/clusters/${encodeURIComponent(clusterId)}/conversation`,
    { episode_id: episodeId }, signal,
  );
  return validateConversation(body, clusterId, episodeId);
}

export async function sendAssistantMessage(
  clusterId: string, message: string, signal?: AbortSignal, episodeId?: string,
): Promise<AssistantConversation> {
  const body = await queryJson<AssistantConversation>(
    `/assistant/clusters/${encodeURIComponent(clusterId)}/conversation/messages`,
    { episode_id: episodeId }, signal, { message },
  );
  return validateConversation(body, clusterId, episodeId);
}

// Event tra ve dan trong luc AI con dang tra loi: `delta` la doan chu vua sinh
// ra, `tool` la ten tool AI dang tu tra cuu (xem query-api/src/assistant/tools.py).
export interface AssistantStreamEvent {
  delta?: string;
  tool?: string;
}

async function readConversationStream(
  response: Response, onEvent: (event: AssistantStreamEvent) => void,
): Promise<AssistantConversation> {
  const reader = response.body?.getReader();
  if (!reader) throw new ApiError("Không đọc được luồng trả lời của AI Assistant.", 502);
  const decoder = new TextDecoder();
  let buffer = "";
  let conversation: AssistantConversation | null = null;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    // 1 event SSE ket thuc bang dong trong; phan con lai co the la event bi cat
    // giua chung nen giu lai cho lan doc sau.
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";
    for (const chunk of chunks) {
      const line = chunk.split("\n").find((part) => part.startsWith("data: "));
      if (!line) continue;
      const event = JSON.parse(line.slice("data: ".length)) as
        AssistantStreamEvent & { error?: string; conversation?: AssistantConversation };
      if (event.error) throw new ApiError(event.error, 502);
      if (event.conversation) conversation = event.conversation;
      else onEvent(event);
    }
  }
  // Stream da het ma khong co event `conversation`: luot chat bi ngat giua
  // duong, khong the coi la thanh cong (se ghi hoi thoai thieu vao cache).
  if (!conversation) throw new ApiError("Luồng trả lời của AI Assistant bị ngắt giữa chừng.", 502);
  return conversation;
}

// Cung endpoint voi sendAssistantMessage, chi khac header Accept (xem
// api-contract.md muc "AI Assistant"): tra ve chu dan tung doan thay vi doi het
// luot moi thay gi. Ket qua cuoi cung giong het ban JSON.
export async function streamAssistantMessage(
  clusterId: string, message: string,
  onEvent: (event: AssistantStreamEvent) => void, signal?: AbortSignal, episodeId?: string,
): Promise<AssistantConversation> {
  const body = await queryJson<AssistantConversation>(
    `/assistant/clusters/${encodeURIComponent(clusterId)}/conversation/messages`,
    { episode_id: episodeId }, signal, { message }, "POST",
    (response) => readConversationStream(response, onEvent),
  );
  return validateConversation(body, clusterId, episodeId);
}

export type AssistantFeedbackRating = "up" | "down";

export interface AssistantFeedbackResponse {
  recorded: boolean;
  langfuse_sent: boolean;
  rating: AssistantFeedbackRating;
}

export function submitAssistantFeedback(
  clusterId: string,
  payload: { message_index: number; rating: AssistantFeedbackRating; comment?: string },
  episodeId?: string,
  signal?: AbortSignal,
): Promise<AssistantFeedbackResponse> {
  return queryJson<AssistantFeedbackResponse>(
    `/assistant/clusters/${encodeURIComponent(clusterId)}/feedback`,
    { episode_id: episodeId },
    signal,
    payload,
  );
}
