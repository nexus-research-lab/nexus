/**
 * INPUT: 项目对话（协调者或线程）的 session key 与可选空态、主智能体目录。
 * OUTPUT: 以主智能体身份复用主窗口 DM 面板（Composer、时间线、inbox 输入、宿主 run 投影、进度条）的项目对话；主智能体未加载时是加载态。
 * POS: 协调者与线程共用的对话装配；对话协议与投影全部归 conversation 域，这里只装配身份。
 */
import { useEffect, useMemo } from "react";

import { getDefaultAgentId } from "@/config/runtime-options";
import { DmChatPanel } from "@/features/conversation/room/dm/panel/dm-chat-panel";
import type { ConversationIntroductionContent } from "@/features/conversation/shared/conversation-empty-introduction";
import { useExecutionResource } from "@/features/conversation/shared/execution/use-execution-resource";
import { useDefaultAgentRuntimeKind } from "@/hooks/settings/use-default-agent-runtime-kind";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { useAgentStore } from "@/store/agent";

interface ProjectConversationPanelProps {
  introduction?: ConversationIntroductionContent;
  sessionKey: string;
}

export function ProjectConversationPanel({ introduction, sessionKey }: ProjectConversationPanelProps) {
  const { t } = useI18n();
  const runtimeKind = useDefaultAgentRuntimeKind();
  const agentId = getDefaultAgentId();
  const agent = useAgentStore((state) => state.agents.find((item) => item.agent_id === agentId));
  const loadAgents = useAgentStore((state) => state.load_agents_from_server);
  const executionResource = useExecutionResource({ sessionKey });
  const sessionIdentity = useMemo(() => ({
    agent_id: agentId,
    chat_type: "dm" as const,
    session_key: sessionKey,
  }), [agentId, sessionKey]);

  useEffect(() => {
    if (!agent) void loadAgents();
  }, [agent, loadAgents]);

  if (!agent) {
    return <UiResourceState className="min-h-0 flex-1" state="loading" title={t("common.loading")} variant="plain" />;
  }
  return (
    <DmChatPanel
      currentAgent={agent}
      executionResource={executionResource}
      introduction={introduction}
      key={sessionKey}
      layout="desktop"
      runtimeKind={runtimeKind}
      sessionIdentity={sessionIdentity}
    />
  );
}
