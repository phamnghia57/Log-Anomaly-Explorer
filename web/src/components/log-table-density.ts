export type LogTableDensity = "compact" | "comfortable";

export const LOG_ROW_HEIGHT: Record<LogTableDensity, number> = {
  compact: 32,
  comfortable: 44,
};

export const LOG_TABLE_DENSITY_STORAGE_KEY = "lae-log-table-density";

export function readLogTableDensity(): LogTableDensity {
  try {
    return localStorage.getItem(LOG_TABLE_DENSITY_STORAGE_KEY) === "compact"
      ? "compact"
      : "comfortable";
  } catch {
    return "comfortable";
  }
}

export function saveLogTableDensity(density: LogTableDensity): void {
  try {
    localStorage.setItem(LOG_TABLE_DENSITY_STORAGE_KEY, density);
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}
