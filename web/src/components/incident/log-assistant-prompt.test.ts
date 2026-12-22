import { describe, expect, it } from "vitest";
import type { StructuredLog } from "@/lib/api";
import { buildLogAssistantPrompt } from "./log-assistant-prompt";

const baseLog: StructuredLog = {
  timestamp: "2026-12-22T03:00:00Z",
  level: "ERROR",
  service: "billing",
  trace_id: "0123456789abcdef0123456789abcdef",
  span_id: "0123456789abcdef",
  message: "Database timeout",
};

describe("buildLogAssistantPrompt", () => {
  it("includes level, service, timestamp, trace_id, and message", () => {
    const prompt = buildLogAssistantPrompt(baseLog);
    expect(prompt).toBe(
      `Phân tích log ERROR của service "billing" lúc 2026-12-22T03:00:00Z (trace_id=0123456789abcdef0123456789abcdef): "Database timeout". Nguyên nhân gốc và cách xử lý là gì?`,
    );
  });

  it("omits trace_id when empty", () => {
    const prompt = buildLogAssistantPrompt({ ...baseLog, trace_id: "" });
    expect(prompt).not.toContain("trace_id=");
    expect(prompt).toContain(`lúc 2026-12-22T03:00:00Z: "Database timeout"`);
  });

  it("normalizes whitespace and truncates long messages to 160 chars", () => {
    const longMessage = `Line 1\n  Line 2   ${"x".repeat(200)}`;
    const prompt = buildLogAssistantPrompt({ ...baseLog, message: longMessage });
    expect(prompt).not.toContain("\n");
    expect(prompt).toContain("…");
    const match = prompt.match(/: "([^"]+)"\./);
    expect(match?.[1].length).toBe(161);
  });
});
