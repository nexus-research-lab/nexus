/**
 * INPUT: Selected history entry and its exact session.
 * OUTPUT: Lazily loaded WorkGraph; late responses cannot cross selection or session boundaries.
 * POS: History detail read owner, separate from the lightweight history directory; read fencing is shared.
 */
import { useMemo } from "react";
import { getExecutionApi } from "@/lib/api/conversation/execution-api";
import type { ExecutionView } from "@/types/conversation/execution";

import { useWorkGraphReadResource } from "./use-workgraph-read-resource";

export function useExecutionViewResource(sessionKey: string | null, executionId: string | null) {
  const scope = JSON.stringify([sessionKey, executionId]);
  const load = useMemo(
    () => sessionKey && executionId ? () => getExecutionApi(sessionKey, executionId) : null,
    [executionId, sessionKey],
  );
  const { error, isLoading, refresh, value } = useWorkGraphReadResource<ExecutionView | null>(scope, load, null);
  return { execution: value, error, isLoading, isStale: Boolean(error && value), refresh };
}
