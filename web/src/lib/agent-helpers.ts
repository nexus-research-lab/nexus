// INPUT: Agent/Subagent 权威名称、运行状态载荷、候选目录与当前翻译函数。
// OUTPUT: 非空展示名称兜底、运行状态解码及同名/缺项可区分的选项列表投影。
// POS: 跨领域无状态 Agent 辅助纯函数；通用序号算法归 shared/lib，领域候选资格归调用方。

import type { I18nContextValue } from "@/shared/i18n/i18n-context";
import {
  buildNamedSelectionOptions,
  includeUnavailableSelection,
  type SelectionOption,
} from "@/shared/lib/selection-options";
import { asUnknownRecord, readNumber, readString } from "@/lib/unknown-value";
import type { AgentRuntimeStatus } from "@/types/agent/agent";

export function getAgentDisplayName(
  name: string | null | undefined,
  t: I18nContextValue["t"],
  kind: "agent" | "subagent" = "agent",
): string {
  return name?.trim() || t(kind === "subagent" ? "agent.subagent_name_fallback" : "agent.name_fallback");
}

const AGENT_RUNTIME_STATUSES = new Set<AgentRuntimeStatus["status"]>([
  "idle",
  "running",
]);

export function parseAgentRuntimeStatus(value: unknown): AgentRuntimeStatus | null {
  const record = asUnknownRecord(value);
  if (!record) {
    return null;
  }
  const agentId = readString(record, "agent_id");
  const runningTaskCount = readNumber(record, "running_task_count");
  const status = readString(record, "status") as AgentRuntimeStatus["status"] | null;
  if (
    !agentId
    || runningTaskCount === null
    || !status
    || !AGENT_RUNTIME_STATUSES.has(status)
  ) {
    return null;
  }
  return {
    agent_id: agentId,
    running_task_count: runningTaskCount,
    status,
  };
}

interface AgentSelectionSource {
  agent_id: string;
  name?: string | null;
  created_at?: number;
}

export type AgentSelectionOption = SelectionOption;

function selectionSource(agent: AgentSelectionSource) {
  return { value: agent.agent_id, label: agent.name, createdAt: agent.created_at };
}

export function buildAgentSelectionOptions(
  agents: readonly AgentSelectionSource[],
  t: I18nContextValue["t"],
  directory: readonly AgentSelectionSource[] = agents,
): AgentSelectionOption[] {
  return buildNamedSelectionOptions(agents.map(selectionSource), {
    fallbackLabel: getAgentDisplayName(null, t),
    numberedLabel: (name, number) => t("common.selection_numbered", { name, number }),
  }, directory.map(selectionSource));
}

export function includeUnavailableAgentSelection(
  options: AgentSelectionOption[],
  value: string,
  t: I18nContextValue["t"],
): AgentSelectionOption[] {
  return includeUnavailableSelection(options, value, t("agent.selection_unavailable"));
}
