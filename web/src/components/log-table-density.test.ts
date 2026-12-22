import { afterEach, describe, expect, it } from "vitest";
import {
  LOG_TABLE_DENSITY_STORAGE_KEY,
  readLogTableDensity,
  saveLogTableDensity,
} from "./log-table-density";

afterEach(() => {
  localStorage.clear();
});

describe("log-table-density", () => {
  it("defaults to comfortable when unset or invalid", () => {
    expect(readLogTableDensity()).toBe("comfortable");
    localStorage.setItem(LOG_TABLE_DENSITY_STORAGE_KEY, "invalid");
    expect(readLogTableDensity()).toBe("comfortable");
  });

  it("persists compact and comfortable choices", () => {
    saveLogTableDensity("compact");
    expect(localStorage.getItem(LOG_TABLE_DENSITY_STORAGE_KEY)).toBe("compact");
    expect(readLogTableDensity()).toBe("compact");

    saveLogTableDensity("comfortable");
    expect(readLogTableDensity()).toBe("comfortable");
  });
});
