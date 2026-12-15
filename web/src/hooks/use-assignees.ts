import { useQuery } from "@tanstack/react-query";
import { listAssignees } from "@/lib/api";
import { useAuthSession } from "./use-auth-session";

export function useAssignees(enabled = true) {
  const session = useAuthSession();
  return useQuery({
    queryKey: ["assignees", session?.session_id],
    queryFn: ({ signal }) => listAssignees(signal),
    enabled: enabled && Boolean(session),
    staleTime: 60_000,
    retry: false,
  });
}
