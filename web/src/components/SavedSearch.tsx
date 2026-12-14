import { useState } from "react";
import type { SearchFormValues } from "./SearchForm";

const KEY = "log-explorer:saved-search";
export function SavedSearch({ params, onLoad }: {
  params: SearchFormValues;
  onLoad: (values: SearchFormValues) => void;
}) {
  const [message, setMessage] = useState("");
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(params));
      setMessage("Đã lưu bộ lọc tìm kiếm gần nhất.");
    } catch {
      setMessage("Không thể lưu bộ lọc trong trình duyệt.");
    }
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) {
        setMessage("Chưa có bộ lọc được lưu.");
        return;
      }
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
      const record = value as Record<string, unknown>;
      const allowed = ["service", "trace_id", "q", "from", "to"] as const;
      const result: SearchFormValues = {};
      for (const key of allowed) {
        if (typeof record[key] === "string") result[key] = record[key];
      }
      if (["", "DEBUG", "INFO", "WARN", "ERROR", "FATAL"].includes(String(record.level))) {
        result.level = record.level as SearchFormValues["level"];
      }
      onLoad(result);
      setMessage("Đã áp dụng bộ lọc đã lưu.");
    } catch {
      setMessage("Không thể đọc bộ lọc đã lưu.");
    }
  }

  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
      <button type="button" className="underline" onClick={save}>Lưu bộ lọc đã tìm</button>
      <button type="button" className="underline" onClick={load}>Mở bộ lọc đã lưu</button>
      <span role="status">{message}</span>
    </div>
  );
}
