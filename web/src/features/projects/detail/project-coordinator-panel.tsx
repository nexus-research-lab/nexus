/**
 * INPUT: 当前项目（协调者 session key）、当前登录用户的显示名与主智能体目录。
 * OUTPUT: 复用主窗口 DM 面板（Composer、时间线、inbox 输入与宿主 run 投影）的协调者对话，空态换成按用户名打招呼的欢迎（界面上统一称 Nexus）与起手建议；主智能体不可用时给出说明。
 * POS: 项目详情左栏；对话协议与投影全部归 conversation 域，这里只装配身份与项目空态文案。
 */
import { CalendarClock, ListChecks, MessageCircleOff, ScanSearch } from "lucide-react";
import { useEffect, useMemo } from "react";

import { getDefaultAgentId } from "@/config/runtime-options";
import { DmChatPanel } from "@/features/conversation/room/dm/panel/dm-chat-panel";
import { useExecutionResource } from "@/features/conversation/shared/execution/use-execution-resource";
import { useDefaultAgentRuntimeKind } from "@/hooks/settings/use-default-agent-runtime-kind";
import { useAuth } from "@/shared/auth/auth-context";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { useAgentStore } from "@/store/agent";
import type { Project } from "@/types/project/project";

export function ProjectCoordinatorPanel({ project }: { project: Project }) {
  const { t } = useI18n();
  const { status: authStatus } = useAuth();
  // 显示名优先，其次登录名；本机免登录时没有名字，只说 Hi。
  const userName = (authStatus?.display_name || authStatus?.username || "").trim();
  const sessionKey = project.coordinator_session_key;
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
  // 起手建议以短标签展示、以完整提示发给协调者；标签与提示随界面语言切换。
  const introduction = useMemo(() => ({
    description: t("project.coordinator_intro_description"),
    suggestions: [
      { icon: ScanSearch, label: t("project.coordinator_suggest_survey"), prompt: t("project.coordinator_suggest_survey_prompt") },
      { icon: ListChecks, label: t("project.coordinator_suggest_plan"), prompt: t("project.coordinator_suggest_plan_prompt") },
      { icon: CalendarClock, label: t("project.coordinator_suggest_schedule"), prompt: t("project.coordinator_suggest_schedule_prompt") },
    ],
    title: userName ? t("project.coordinator_intro_title", { name: userName }) : t("project.coordinator_intro_title_anonymous"),
  }), [t, userName]);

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
      introduction={introduction}
      key={sessionIdentity.session_key}
      layout="desktop"
      runtimeKind={runtimeKind}
      sessionIdentity={sessionIdentity}
    />
  );
}
