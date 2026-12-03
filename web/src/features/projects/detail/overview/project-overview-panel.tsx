/**
 * INPUT: 当前项目、面板展开态、窄屏标识，以及「编辑指令」「重新指定目录」、展开 / 还原与收起命令。
 * OUTPUT: 详情右侧整高概览面板：与对话 Header 同行的工作台式顶栏（上下文 / 定时 / 记忆标签、展开 / 还原、收起），下方是当前 tab 的内容。
 * POS: 项目概览编排层；各 tab 自管资源，首次打开才挂载、之后切换只隐藏，保留浏览与编辑状态；切换项目时整面板按 projectId 重挂载。
 */
import { BookOpen, Brain, CalendarClock, Maximize2, Minimize2, PanelRight, type LucideIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";

import { MemoryView } from "@/features/memory/memory-view";
import type { TranslationKey } from "@/shared/i18n/messages";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { WORKSPACE_PANEL_HEADER_ICON_CLASS } from "@/shared/ui/workspace/surface/workspace-header-layout";
import { WorkspacePanelTab, WorkspacePanelTabBar } from "@/shared/ui/workspace/surface/workspace-panel-tab-bar";
import type { Project } from "@/types/project/project";

import { createProjectMemorySource } from "./project-memory-source";
import { ProjectContextTab } from "./project-context-tab";
import { ProjectScheduledTab } from "./project-scheduled-tab";

type ProjectOverviewTab = "context" | "scheduled" | "memory";

const TABS: ReadonlyArray<{ icon: LucideIcon; labelKey: TranslationKey; value: ProjectOverviewTab }> = [
  { icon: BookOpen, labelKey: "project.tab_context", value: "context" },
  { icon: CalendarClock, labelKey: "project.tab_scheduled", value: "scheduled" },
  { icon: Brain, labelKey: "project.tab_memory", value: "memory" },
];

interface ProjectOverviewPanelProps {
  expanded: boolean;
  narrow: boolean;
  onClose: () => void;
  onEditInstructions: () => void;
  onRepickWorkDir: () => void;
  onToggleExpand: () => void;
  project: Project;
}

export function ProjectOverviewPanel({
  expanded,
  narrow,
  onClose,
  onEditInstructions,
  onRepickWorkDir,
  onToggleExpand,
  project,
}: ProjectOverviewPanelProps) {
  const { t } = useI18n();
  const idPrefix = useId();
  const [tab, setTab] = useState<ProjectOverviewTab>("context");
  const [visited, setVisited] = useState<ReadonlySet<ProjectOverviewTab>>(() => new Set(["context"]));
  const memorySource = useMemo(() => createProjectMemorySource(project.project_id), [project.project_id]);
  const selectTab = (next: ProjectOverviewTab) => {
    setTab(next);
    setVisited((current) => (current.has(next) ? current : new Set(current).add(next)));
  };
  const tabId = (value: ProjectOverviewTab) => `${idPrefix}-tab-${value}`;
  const panelId = (value: ProjectOverviewTab) => `${idPrefix}-panel-${value}`;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <WorkspacePanelTabBar
        actions={(
          <>
            {narrow ? null : (
              <UiIconButton
                aria-label={t(expanded ? "workbench.restore_width" : "workbench.expand")}
                aria-pressed={expanded}
                focusInset
                onClick={onToggleExpand}
                size="sm"
                tooltip={t(expanded ? "workbench.restore_width" : "workbench.expand")}
                variant="ghost"
              >
                {expanded
                  ? <Minimize2 aria-hidden="true" className={WORKSPACE_PANEL_HEADER_ICON_CLASS} />
                  : <Maximize2 aria-hidden="true" className={WORKSPACE_PANEL_HEADER_ICON_CLASS} />}
              </UiIconButton>
            )}
            <UiIconButton
              aria-label={t("project.overview_close")}
              aria-pressed
              className="bg-(--surface-interactive-active-background) text-(--text-strong)"
              focusInset
              onClick={onClose}
              size="sm"
              tooltip={t("project.overview_close")}
              variant="ghost"
            >
              <PanelRight aria-hidden="true" className="h-4 w-4" />
            </UiIconButton>
          </>
        )}
        ariaLabel={t("project.overview_title")}
      >
        {TABS.map((item) => (
          <WorkspacePanelTab
            active={tab === item.value}
            controls={panelId(item.value)}
            icon={item.icon}
            id={tabId(item.value)}
            key={item.value}
            label={t(item.labelKey)}
            onSelect={() => selectTab(item.value)}
          />
        ))}
      </WorkspacePanelTabBar>
      {TABS.map(({ value }) => (visited.has(value) ? (
        <div
          aria-labelledby={tabId(value)}
          className={cn("min-h-0 min-w-0 flex-1 flex-col", tab === value ? "flex" : "hidden")}
          hidden={tab !== value}
          id={panelId(value)}
          key={value}
          role="tabpanel"
        >
          {value === "context" ? (
            <ProjectContextTab
              instructions={project.instructions}
              onEditInstructions={onEditInstructions}
              onRepickWorkDir={onRepickWorkDir}
              projectId={project.project_id}
              workDir={project.work_dir}
              workDirMissing={project.work_dir_state === "missing"}
            />
          ) : value === "scheduled" ? (
            <ProjectScheduledTab sessionKey={project.coordinator_session_key} />
          ) : (
            <MemoryView source={memorySource} />
          )}
        </div>
      ) : null))}
    </div>
  );
}
