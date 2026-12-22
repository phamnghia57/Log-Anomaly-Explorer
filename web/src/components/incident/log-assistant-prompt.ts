import type { StructuredLog } from "@/lib/api";

const MAX_MESSAGE_CHARS = 160;

export function buildLogAssistantPrompt(log: StructuredLog): string {
  const normalized = log.message.replace(/\s+/g, " ").trim();
  const excerpt = normalized.length > MAX_MESSAGE_CHARS
    ? `${normalized.slice(0, MAX_MESSAGE_CHARS)}…`
    : normalized;
  const tracePart = log.trace_id ? ` (trace_id=${log.trace_id})` : "";
  return `Phân tích log ${log.level} của service "${log.service}" lúc ${log.timestamp}${tracePart}: "${excerpt}". Nguyên nhân gốc và cách xử lý là gì?`;
}
