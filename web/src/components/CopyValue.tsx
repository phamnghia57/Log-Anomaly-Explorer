import { useState } from "react";

export function CopyValue({ value, label }: { value: string; label: string }) {
  const [message, setMessage] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setMessage("Đã sao chép");
    } catch {
      setMessage("Không thể sao chép");
    }
  }

  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" className="text-xs underline" onClick={copy}>Sao chép {label}</button>
      <span role="status" className="text-xs">{message}</span>
    </span>
  );
}
