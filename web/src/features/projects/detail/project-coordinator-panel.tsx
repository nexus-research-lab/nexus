/**
 * INPUT: 项目的协调者 session key 与主智能体目录。
 * OUTPUT: 复用主窗口 DM 面板（Composer、时间线、inbox 输入与宿主 run 投影）的协调者对话；主智能体不可用时给出说明。
 * POS: 项目详情左栏；对话协议与投影全部归 conversation 域，这里只装配身份。
 */
import { MessageCircleOff } from "lucide-react";
import { useEffect, useMemo } from "react";

import { getDefaultAgentId } from "@/config/runtime-options";
import { DmChatPanel } from "@/features/conversation/room/dm/panel/dm-chat-panel";
import { useExecutionResource } from "@/features/conversation/shared/execution/use-execution-resource";
import { useDefaultAgentRuntimeKind } from "@/hooks/settings/use-default-agent-runtime-kind";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { useAgentStore } from "@/store/agent";

export function ProjectCoordinatorPanel({ sessionKey }: { sessionKey: string | undefined }) {
  const { t } = useI18n();
  const runtimeKind = useDefaultAgentRuntimeKind();
  const agentId = getDefaultAgentId();
  const agent = useAgentStore((state) => state.agents.find((item) => item.agent_id === agentId));
  const loadAgents = useAgentStore((state) => state.load_agents_from_server);
  const executionResource = useExecutionResource({ sessionKey: sessionKey ?? null });
  const sessionIdentity = useMemo(() => sessionKey ? {
    agent_id: agentId,
    chat_type: "dm" as const,
    session_key: sessionKey,
  } : null, [agentId, sessionKey]);

  useEffect(() => {
    if (!agent) void loadAgents();
  }, [agent, loadAgents]);

  if (!sessionIdentity) {
    return (
      <UiResourceState
        className="min-h-0 flex-1"
        description={t("project.coordinator_unavailable_description")}
        icon={<MessageCircleOff className="h-5 w-5 text-(--icon-default)" />}
        state="empty"
        title={t("project.coordinator_unavailable")}
        variant="plain"
      />
    );
  }
  if (!agent) {
    return <UiResourceState className="min-h-0 flex-1" state="loading" title={t("common.loading")} variant="plain" />;
  }
  return (
    <DmChatPanel
      currentAgent={agent}
      executionResource={executionResource}
      key={sessionIdentity.session_key}
      layout="desktop"
      runtimeKind={runtimeKind}
      sessionIdentity={sessionIdentity}
    />
  );
}
