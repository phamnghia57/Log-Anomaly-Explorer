import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { streamAssistantMessage } from "@/lib/api";
import { ApiError } from "@/lib/api-base";
import { assistantConversationKey } from "@/lib/queries";

type Turn = { question: string; text: string; tools: string[] };
type Thread = { draft: string; turn?: Turn; error?: Error };
const emptyThread: Thread = { draft: "" };

// The incident page owns these drafts and streams, independently of its visible episode.
export function useAssistantThreads(clusterId: string) {
  const client = useQueryClient();
  const [threads, setThreads] = useState<ReadonlyMap<string, Thread>>(() => new Map());
  const active = useRef(new Map<string, AbortController>());

  useEffect(() => {
    const requests = active.current;
    return () => {
      for (const controller of requests.values()) controller.abort();
      requests.clear();
    };
  }, []);

  function update(episodeId: string, change: (thread: Thread) => Thread) {
    setThreads((previous) => {
      const next = new Map(previous);
      next.set(episodeId, change(next.get(episodeId) ?? emptyThread));
      return next;
    });
  }

  async function send(episodeId: string, question: string) {
    if (!question.trim() || active.current.has(episodeId)) return;
    const controller = new AbortController();
    active.current.set(episodeId, controller);
    const isActive = () => active.current.get(episodeId) === controller;
    update(episodeId, () => ({ draft: "", turn: { question, text: "", tools: [] } }));
    try {
      const conversation = await streamAssistantMessage(clusterId, question, (event) => {
        if (!isActive()) return;
        update(episodeId, (thread) => !thread.turn ? thread : {
          ...thread,
          turn: {
            ...thread.turn,
            text: thread.turn.text + (event.delta ?? ""),
            tools: event.tool ? [...thread.turn.tools, event.tool] : thread.turn.tools,
          },
        });
      }, controller.signal, episodeId);
      if (!isActive()) return;
      const queryKey = assistantConversationKey(clusterId, episodeId);
      await client.cancelQueries({ queryKey, exact: true });
      if (isActive()) {
        client.setQueryData(queryKey, conversation);
        update(episodeId, () => emptyThread);
      }
    } catch (error) {
      if (!isActive()) return;
      update(episodeId, () => ({
        draft: question,
        error: error instanceof Error ? error : new Error("Không gửi được câu hỏi."),
      }));
      if (error instanceof ApiError && error.status === 409) {
        void client.invalidateQueries({ queryKey: ["cluster", clusterId] });
        void client.invalidateQueries({ queryKey: ["incident-episodes", clusterId] });
      }
    } finally {
      if (isActive()) active.current.delete(episodeId);
    }
  }

  function stop(episodeId: string) {
    const controller = active.current.get(episodeId);
    if (!controller) return;
    active.current.delete(episodeId);
    controller.abort();
    update(episodeId, (thread) => ({ draft: thread.turn?.question ?? thread.draft }));
    void client.invalidateQueries({ queryKey: assistantConversationKey(clusterId, episodeId), exact: true });
  }

  return {
    get: (episodeId?: string) => episodeId === undefined ? emptyThread : (threads.get(episodeId) ?? emptyThread),
    setDraft: (episodeId: string, draft: string) => update(episodeId, (thread) => ({ ...thread, draft })),
    send,
    stop,
  };
}
