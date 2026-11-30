// INPUT: 子智能体来源、可选任务/宿主 Agent 过滤与权威重读动作。
// OUTPUT: 匹配 `subagent_task_changed` 事件后的合并单飞重读；后台延后、重连补读由共享协调器持有。
// POS: 子智能体列表与线程的实时失效适配层；事件随已绑定的会话/Room 投递，不额外订阅应用事件。
"use client";

import { useCallback } from "react";

import { useAppEventRefresh } from "@/lib/websocket/use-app-event-refresh";
import type { EventMessage } from "@/types/generated/protocol";
import type { SubagentTaskSource } from "@/types/conversation/subagent-task";

import { isSubagentTaskChangeFor } from "./subagent-task-model";

interface SubagentTaskRealtimeRefreshOptions {
  enabled: boolean;
  hostAgentId?: string | null;
  onChanged: () => Promise<void>;
  source: SubagentTaskSource;
  taskId?: string | null;
}

export function useSubagentTaskRealtimeRefresh({
  enabled,
  hostAgentId,
  onChanged,
  source,
  taskId,
}: SubagentTaskRealtimeRefreshOptions): void {
  const handleEvent = useCallback(
    (event: EventMessage) => isSubagentTaskChangeFor(event, source, taskId, hostAgentId),
    [hostAgentId, source, taskId],
  );

  useAppEventRefresh({
    enabled,
    onEvent: handleEvent,
    refresh: onChanged,
    subscription: null,
  });
}
