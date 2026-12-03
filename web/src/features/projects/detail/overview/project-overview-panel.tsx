/**
 * INPUT: 当前项目与「重新指定目录」入口。
 * OUTPUT: 详情右侧概览面板：文件 / 定时 / 记忆三个 tab；切换项目时整面板按 projectId 重挂载。
 * POS: 项目概览编排层；各 tab 自管资源，Threads tab 留给后续阶段。
 */
import { CalendarClock, Brain, FolderOpen } from "lucide-react";
import { useMemo, useState } from "react";

import { MemoryView } from "@/features/memory/memory-view";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiTabs } from "@/shared/ui/navigation/tabs";
import type { Project } from "@/types/project/project";

import { createProjectMemorySource } from "./project-memory-source";
import { ProjectFilesTab } from "./project-files-tab";
import { ProjectScheduledTab } from "./project-scheduled-tab";

type ProjectOverviewTab = "files" | "scheduled" | "memory";

interface ProjectOverviewPanelProps {
  onRepickWorkDir: () => void;
  project: Project;
}

export function ProjectOverviewPanel({ onRepickWorkDir, project }: ProjectOverviewPanelProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<ProjectOverviewTab>("files");
  const memorySource = useMemo(() => createProjectMemorySource(project.project_id), [project.project_id]);

  return (
    <aside className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={t("project.overview_title")}>
      <div className="shrink-0 px-3 pt-2">
        <UiTabs
          activeValue={tab}
          ariaLabel={t("project.overview_title")}
          onChange={setTab}
          options={[
            { icon: FolderOpen, label: t("project.tab_files"), value: "files" },
            { icon: CalendarClock, label: t("project.tab_scheduled"), value: "scheduled" },
            { icon: Brain, label: t("project.tab_memory"), value: "memory" },
          ]}
        />
      </div>
      {tab === "files" ? (
        <ProjectFilesTab
          onRepickWorkDir={onRepickWorkDir}
          projectId={project.project_id}
          workDirMissing={project.work_dir_state === "missing"}
        />
      ) : tab === "scheduled" ? (
        <ProjectScheduledTab sessionKey={project.coordinator_session_key} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <MemoryView source={memorySource} />
        </div>
      )}
    </aside>
  );
}
