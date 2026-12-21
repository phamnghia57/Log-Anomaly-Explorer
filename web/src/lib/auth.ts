import { create } from "zustand";
import { API_BASE_URL, ApiError } from "./api-base";

export interface AuthSession { token: string; expires_at: string; session_id: string }
type AuthStatus = "initializing" | "anonymous" | "authenticated" | "expired" | "unavailable";
export const AUTH_STORAGE_KEY = "log-anomaly-explorer.auth"; // remove legacy tokens only
export const SESSION_EXPIRED_MESSAGE = "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
export class SessionExpiredError extends Error {
  constructor() { super(SESSION_EXPIRED_MESSAGE); }
}
export const useAuthStore = create<{
  session: AuthSession | null; status: AuthStatus; generation: number;
}>(() => ({ session: null, status: "initializing", generation: 0 }));

let expiryTimer: number | undefined;
let refreshing: { generation: number; promise: Promise<AuthSession> } | undefined;
let channel: BroadcastChannel | undefined;

export function isAuthSession(value: unknown): value is AuthSession {
  if (!value || typeof value !== "object") return false;
  const session = value as Partial<AuthSession>;
  return typeof session.token === "string" && session.token.trim().length > 0
    && typeof session.expires_at === "string" && Number.isFinite(Date.parse(session.expires_at))
    && typeof session.session_id === "string" && session.session_id.trim().length > 0;
}
function removeLegacyToken() {
  try { window.localStorage.removeItem(AUTH_STORAGE_KEY); } catch { /* memory auth works without storage */ }
}
export function clearSession(status: "anonymous" | "expired" = "anonymous") {
  window.clearTimeout(expiryTimer);
  expiryTimer = undefined;
  removeLegacyToken();
  useAuthStore.setState((state) => ({ session: null, status, generation: state.generation + 1 }));
}
export function saveSession(value: AuthSession) {
  if (!isAuthSession(value)) throw new Error("Phản hồi đăng nhập không hợp lệ.");
  if (Date.parse(value.expires_at) <= Date.now()) throw new SessionExpiredError();
  const current = getSession();
  if (current && current.session_id !== value.session_id) clearSession();
  removeLegacyToken();
  const session = { token: value.token, expires_at: value.expires_at, session_id: value.session_id };
  useAuthStore.setState({ session, status: "authenticated" });
  window.clearTimeout(expiryTimer);
  expiryTimer = window.setTimeout(() => { void refreshSession(true).catch(() => {}); },
    Math.min(Math.max(1, Date.parse(session.expires_at) - Date.now()), 2_147_483_647));
}
// An expired access token may still belong to a refreshable session.
export function getSession() { return useAuthStore.getState().session; }
export function authGeneration() { return useAuthStore.getState().generation; }

async function authLock<T>(callback: () => Promise<T>): Promise<T> {
  if (!navigator.locks) throw new ApiError("Trình duyệt cần hỗ trợ Web Locks để đăng nhập an toàn.", 0);
  return navigator.locks.request("lae-auth-session", callback);
}
async function authPost(action: "login" | "refresh" | "logout" | "password", payload?: Record<string, string>,
                        accessToken?: string) {
  if (new URL(API_BASE_URL).origin !== window.location.origin) {
    throw new ApiError("Cần cấu hình API qua /api trên cùng địa chỉ với web.", 0);
  }
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/auth/${action}`, {
      method: "POST", headers: {
        "Content-Type": "application/json", "X-CSRF-Protection": "1",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(payload ?? {}), credentials: "same-origin", cache: "no-store", redirect: "error",
    });
  } catch {
    throw new ApiError("Không kết nối được máy chủ. Vui lòng thử lại.", 0);
  }
  if (action === "password" && !response.ok) {
    if (response.headers.get("X-Auth-Reason") === "password_changed") {
      throw new PasswordChangedError();
    }
    const messages: Record<number, string> = {
      400: "Mật khẩu hiện tại không đúng.",
      401: "Phiên đã thay đổi. Vui lòng tải lại trang và thử lại.",
      409: "Tài khoản vừa thay đổi. Vui lòng tải lại trang và thử lại.",
      422: "Dùng mật khẩu khác mật khẩu hiện tại, dài từ 15 đến 128 ký tự.",
      429: "Bạn đã thử quá nhiều lần. Vui lòng thử lại sau.",
    };
    throw new ApiError(messages[response.status] ?? "Không thể xác nhận đổi mật khẩu. Vui lòng thử lại.", response.status);
  }
  if (action === "login" && response.status === 429) {
    const seconds = Number(response.headers.get("Retry-After"));
    const wait = Number.isSafeInteger(seconds) && seconds > 0 ? ` sau ${seconds} giây` : " sau ít phút";
    throw new ApiError(`Đã thử đăng nhập quá nhiều lần. Vui lòng thử lại${wait}.`, 429);
  }
  if (!response.ok) throw new ApiError(response.status >= 500
    ? "Dịch vụ đăng nhập tạm thời không khả dụng. Vui lòng thử lại."
    : action === "login" ? "Đăng nhập không thành công. Vui lòng kiểm tra tên đăng nhập và mật khẩu."
    : SESSION_EXPIRED_MESSAGE, response.status);
  return response;
}
async function readSession(response: Response) {
  const body: unknown = await response.json().catch(() => null);
  if (!isAuthSession(body)) throw new ApiError("Không thể hoàn tất đăng nhập. Vui lòng thử lại.", 502);
  return { token: body.token, expires_at: body.expires_at, session_id: body.session_id };
}

export async function loginSession(username: string, password: string): Promise<AuthSession> {
  clearSession();
  const generation = authGeneration();
  return authLock(async () => {
    if (generation !== authGeneration()) throw new SessionExpiredError();
    const session = await readSession(await authPost("login", { username, password }));
    if (generation !== authGeneration()) throw new SessionExpiredError();
    saveSession(session);
    channel?.postMessage("login");
    return session;
  });
}

export function refreshSession(force = false): Promise<AuthSession> {
  const generation = authGeneration();
  if (refreshing?.generation === generation) return refreshing.promise;
  const current = getSession();
  if (!force && current && Date.parse(current.expires_at) > Date.now()) return Promise.resolve(current);
  const task = authLock(async () => {
    if (generation !== authGeneration()) throw new SessionExpiredError();
    const session = await readSession(await authPost("refresh",
      current ? { expected_session_id: current.session_id } : undefined));
    if (generation !== authGeneration()) throw new SessionExpiredError();
    if (current && current.session_id !== session.session_id) throw new SessionExpiredError();
    saveSession(session);
    return session;
  }).catch((error: unknown) => {
    if (generation === authGeneration()) {
      if (error instanceof SessionExpiredError || (error instanceof ApiError && error.status === 401)) {
        clearSession(current ? "expired" : "anonymous");
      } else useAuthStore.setState({ status: "unavailable" });
    }
    throw error;
  });
  refreshing = { generation, promise: task };
  void task.finally(() => { if (refreshing?.promise === task) refreshing = undefined; }).catch(() => {});
  return task;
}

export class PasswordChangedError extends Error {
  constructor() { super("Mật khẩu đã đổi. Vui lòng đăng nhập lại bằng mật khẩu mới."); }
}

export async function changePassword(currentPassword: string, newPassword: string) {
  const generation = authGeneration();
  const session = getSession();
  if (!session) throw new SessionExpiredError();
  if (Date.parse(session.expires_at) <= Date.now()) await refreshSession();
  return authLock(async () => {
    const current = getSession();
    if (generation !== authGeneration() || current?.session_id !== session.session_id) throw new SessionExpiredError();
    try {
      const response = await authPost("password", {
        current_password: currentPassword, new_password: newPassword,
      }, current.token);
      if (generation !== authGeneration()) throw new SessionExpiredError();
      const renewed = await readSession(response);
      if (generation !== authGeneration()) throw new SessionExpiredError();
      if (renewed.session_id !== current.session_id) throw new PasswordChangedError();
      saveSession(renewed);
      channel?.postMessage({ type: "password", session_id: current.session_id });
    } catch (error) {
      if (error instanceof PasswordChangedError && generation === authGeneration()) {
        channel?.postMessage({ type: "logout", session_id: current.session_id });
        clearSession("expired");
      }
      throw error;
    }
  });
}

// A request started before password rotation can still reject the previous access token.
export async function clearRejectedSession(token: string) {
  const generation = authGeneration();
  const clearIfCurrent = async () => {
    if (generation === authGeneration() && getSession()?.token === token) clearSession("expired");
  };
  if (!navigator.locks) return clearIfCurrent();
  await authLock(clearIfCurrent);
}

export async function logoutSession() {
  // Keep the UI honest: a network failure must not be reported as server logout.
  const current = getSession();
  const generation = authGeneration();
  if (!current) throw new SessionExpiredError();
  await authLock(async () => {
    if (generation !== authGeneration()) throw new SessionExpiredError();
    const response = await authPost("logout", { expected_session_id: current.session_id }, current.token);
    if (response.status !== 204) throw new ApiError("Chưa xác nhận đăng xuất.", 502);
    channel?.postMessage({ type: "logout", session_id: current.session_id });
    if (generation !== authGeneration()) throw new SessionExpiredError();
    clearSession();
  });
}
export function restoreSession() {
  removeLegacyToken();
  if (!getSession()) useAuthStore.setState({ status: "initializing" });
  return refreshSession(true);
}
export function startAuthSync() {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const connection = new BroadcastChannel("lae-auth-session");
  channel = connection;
  connection.onmessage = (event) => {
    const message: unknown = event.data;
    if (message && typeof message === "object" && "type" in message
        && "session_id" in message && typeof message.session_id === "string"
        && getSession()?.session_id === message.session_id) {
      if (message.type === "logout") clearSession();
      if (message.type === "password") void refreshSession(true).catch(() => {});
    }
    if (event.data === "login") {
      // The pending request from the previous identity is discarded before restoring.
      const old = refreshing?.promise;
      clearSession();
      void Promise.resolve(old).catch(() => {}).then(() => restoreSession()).catch(() => {});
      useAuthStore.setState({ status: "initializing" });
    }
  };
  return () => { connection.close(); if (channel === connection) channel = undefined; };
}
