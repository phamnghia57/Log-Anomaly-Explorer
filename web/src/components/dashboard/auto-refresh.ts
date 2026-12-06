const STORAGE_KEY = "lae-dashboard-auto-refresh";
export const DEFAULT_AUTO_REFRESH = { value: "30s", label: "30 giây", ms: 30_000 };

export const AUTO_REFRESH_OPTIONS: { value: string; label: string; ms: number | false }[] = [
  { value: "off", label: "Tắt", ms: false },
  { value: "10s", label: "10 giây", ms: 10_000 },
  DEFAULT_AUTO_REFRESH,
  { value: "1m", label: "1 phút", ms: 60_000 },
];

export function readAutoRefresh(): number | false {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return (AUTO_REFRESH_OPTIONS.find(option => option.value === saved) ?? DEFAULT_AUTO_REFRESH).ms;
  } catch {
    return DEFAULT_AUTO_REFRESH.ms;
  }
}

export function saveAutoRefresh(ms: number | false) {
  const option = AUTO_REFRESH_OPTIONS.find(option => option.ms === ms);
  if (!option) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, option.value);
  } catch {
    // Lựa chọn vẫn có hiệu lực trên trang hiện tại nếu localStorage bị chặn.
  }
}
