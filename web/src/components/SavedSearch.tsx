import { useState } from "react";
import type { SearchFormValues } from "./SearchForm";

const KEY = "log-explorer:saved-search";
export function SavedSearch({ params, onLoad }: { params: SearchFormValues; onLoad: (values: SearchFormValues) => void }) {
  const [message, setMessage] = useState("");
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(params)); setMessage("?? l?u b? l?c t?m ki?m g?n nh?t."); }
    catch { setMessage("Kh?ng th? l?u b? l?c trong tr?nh duy?t."); }
  }
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) { setMessage("Ch?a c? b? l?c ???c l?u."); return; }
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
      const record = value as Record<string, unknown>;
      const allowed = ["service", "trace_id", "q", "from"] as const;
      const result: SearchFormValues = {};
      for (const key of allowed) if (typeof record[key] === "string") result[key] = record[key];
      if (["", "DEBUG", "INFO", "WARN", "ERROR", "FATAL"].includes(String(record.level))) result.level = record.level as SearchFormValues["level"];
      onLoad(result); setMessage("?? ?p d?ng b? l?c ?? l?u.");
    } catch { setMessage("Kh?ng th? ??c b? l?c ?? l?u."); }
  }
  return <div className="mb-3 flex flex-wrap items-center gap-3 text-sm"><button type="button" className="underline" onClick={save}>L?u b? l?c ?? t?m</button><button type="button" className="underline" onClick={load}>M? b? l?c ?? l?u</button><span role="status">{message}</span></div>;
}
