/**
 * INPUT: 线程作用域（主窗口或项目）、线程 ID、收尾结局与用户直接开的任务。
 * OUTPUT: `/main/threads` 与 `/projects/{id}/threads` 的类型化客户端：列出、收尾，以及主窗口新建任务。
 * POS: 常驻线程 HTTP 传输边界；不读取 Store，不解释状态或错误文案。
 */
import { getAgentApiBaseUrl } from "@/config/runtime-endpoints";
import { requestApi } from "@/lib/api/core/http";
import type {
  MainThreadStartInput,
  ThreadOutcome,
  ThreadScope,
  ThreadView,
} from "@/types/conversation/thread";

function threadsUrl(scope: ThreadScope, suffix = ""): string {
  const base = scope.kind === "main"
    ? `${getAgentApiBaseUrl()}/main/threads`
    : `${getAgentApiBaseUrl()}/projects/${encodeURIComponent(scope.projectId)}/threads`;
  return `${base}${suffix}`;
}

export async function listThreadsApi(scope: ThreadScope): Promise<ThreadView[]> {
  return requestApi<ThreadView[]>(threadsUrl(scope), { method: "GET" });
}

export async function closeThreadApi(scope: ThreadScope, threadId: string, outcome: ThreadOutcome): Promise<ThreadView> {
  return requestApi<ThreadView>(threadsUrl(scope, `/${encodeURIComponent(threadId)}/close`), {
    method: "POST",
    body: JSON.stringify({ outcome }),
  });
}

export async function startMainThreadApi(input: MainThreadStartInput): Promise<ThreadView> {
  return requestApi<ThreadView>(threadsUrl({ kind: "main" }), {
    method: "POST",
    body: JSON.stringify(input),
  });
}
