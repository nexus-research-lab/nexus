/**
 * INPUT: 当前项目（协调者 session key）与当前登录用户的显示名。
 * OUTPUT: 协调者对话（与主窗口同一套个人助理呈现：不显示过程、流内任务卡；Composer 保留权限模式），空态换成按用户名打招呼的欢迎（界面上统一称 Nexus）与起手建议；主智能体不可用时给出说明。
 * POS: 项目详情左栏；对话装配复用 conversation/room/dm/main-agent-session-panel.tsx，这里只给项目空态文案。
 */
import { CalendarClock, ListChecks, MessageCircleOff, ScanSearch } from "lucide-react";
import { useMemo } from "react";

import { MainAgentSessionPanel } from "@/features/conversation/room/dm/main-agent-session-panel";
import { useAuth } from "@/shared/auth/auth-context";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import type { ThreadScope } from "@/types/conversation/conversation";
import type { Project } from "@/types/project/project";

export function ProjectCoordinatorPanel({
  onOpenThread,
  onOpenWorkspaceFile,
  project,
}: {
  onOpenThread?: (threadId: string) => void;
  onOpenWorkspaceFile?: (path: string, workspaceAgentId?: string | null) => void;
  project: Project;
}) {
  const { t } = useI18n();
  const { status: authStatus } = useAuth();
  // 显示名优先，其次登录名；本机免登录时没有名字，只说 Hi。
  const userName = (authStatus?.display_name || authStatus?.username || "").trim();
  const sessionKey = project.coordinator_session_key;
  const threadScope = useMemo<ThreadScope>(() => ({ kind: "project", projectId: project.project_id }), [project.project_id]);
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

  if (!sessionKey) {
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
  // 协调者是项目的前厅：与主窗口同一套呈现，只给结论，不显示思考、工具过程与自动审核等系统事件；
  // 开出或续用的线程以流内任务卡出现在回复下方，过程留在项目线程里看。
  return (
    <MainAgentSessionPanel
      hideProcess
      introduction={introduction}
      onOpenThread={onOpenThread}
      onOpenWorkspaceFile={onOpenWorkspaceFile}
      personal
      sessionKey={sessionKey}
      threadScope={threadScope}
    />
  );
}
