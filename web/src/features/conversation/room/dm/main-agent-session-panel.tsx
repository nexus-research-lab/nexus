/**
 * INPUT: 主智能体常驻对话（项目协调者或后台线程）的 session key、可选空态、呈现方式与打开工作区文件的回调、主智能体目录。
 * OUTPUT: 以主智能体身份复用主窗口 DM 面板（不显示系统事件；个人助理呈现与线程作用域由调用方声明）（Composer、时间线、inbox 输入、宿主 run 投影、进度条）的对话；主智能体未加载时是加载态。
 * POS: 主窗口之外的主智能体常驻对话装配（项目协调者、项目与主窗口的后台线程）；对话协议与投影全部归 DM 面板，这里只装配身份。
 */
import { useEffect, useMemo } from "react";

import { getDefaultAgentId } from "@/config/runtime-options";
import { DmChatPanel } from "@/features/conversation/room/dm/panel/dm-chat-panel";
import type { ConversationIntroductionContent } from "@/features/conversation/shared/conversation-empty-introduction";
import { useExecutionResource } from "@/features/conversation/shared/execution/use-execution-resource";
import { MAIN_AGENT_RUNTIME_KIND } from "@/hooks/settings/use-default-agent-runtime-kind";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { useAgentStore } from "@/store/agent";
import type { ThreadScope } from "@/types/conversation/conversation";

interface MainAgentSessionPanelProps {
  /** 前厅（项目协调者）与主窗口一样不显示过程：思考、工具、中间叙述与系统事件；后台线程保留过程。 */
  hideProcess?: boolean;
  introduction?: ConversationIntroductionContent;
  /** 有它时流内任务卡与线程回报可点击，直接打开工作台里的任务详情。 */
  onOpenThread?: (threadId: string) => void;
  /** 有它时交付文件卡可「预览」，在工作台打开文件。 */
  onOpenWorkspaceFile?: (path: string, workspaceAgentId?: string | null) => void;
  personal?: boolean;
  sessionKey: string;
  /** 对话所属的线程作用域：流内任务卡读该作用域的任务快照，转发气泡据此标来源。 */
  threadScope?: ThreadScope;
}

export function MainAgentSessionPanel({
  hideProcess, introduction, onOpenThread, onOpenWorkspaceFile, personal, sessionKey, threadScope,
}: MainAgentSessionPanelProps) {
  const { t } = useI18n();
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
      hideProcess={hideProcess}
      // 这里装配的都是主智能体常驻对话（项目协调者、项目与主窗口的后台线程）：系统事件一律不显示。
      hideSystemEvents
      introduction={introduction}
      key={sessionKey}
      layout="desktop"
      onOpenThread={onOpenThread}
      onOpenWorkspaceFile={onOpenWorkspaceFile}
      personal={personal}
      runtimeKind={MAIN_AGENT_RUNTIME_KIND}
      sessionIdentity={sessionIdentity}
      threadScope={threadScope}
    />
  );
}
