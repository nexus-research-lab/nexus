// INPUT: 当前 i18n、平台、是否桌面 App（终端）与主窗口/项目任务、产出、定时、工作图/子智能体可用性。
// OUTPUT: 工作台可打开视图的有序定义（图标、名称、快捷键）。
// POS: 启动页列表与标签栏「+」菜单共用的唯一视图目录；不持有打开命令。

import {
  Bot,
  CalendarClock,
  Folder,
  Globe,
  ListChecks,
  Package,
  Terminal,
  Workflow,
  type LucideIcon,
} from "lucide-react";

import { isTerminalDesktopRuntime } from "@/config/desktop-runtime";
import type { I18nContextValue } from "@/shared/i18n/i18n-context";

export type WorkbenchLaunchActionId = "tasks" | "deliverables" | "scheduled" | "files" | "terminal" | "browser" | "workgraph" | "subagents";

export interface WorkbenchLaunchAction {
  icon: LucideIcon;
  id: WorkbenchLaunchActionId;
  label: string;
  shortcut?: string;
}

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
}

export function buildWorkbenchLaunchActions(
  t: I18nContextValue["t"],
  options: { hasScheduled?: boolean; hasSubagentTasks: boolean; hasTasks: boolean; hasWorkGraph: boolean },
): WorkbenchLaunchAction[] {
  const isMac = isMacPlatform();
  const actions: WorkbenchLaunchAction[] = [
    {
      icon: Folder,
      id: "files",
      label: t("workbench.tab_files"),
      shortcut: isMac ? "⇧⌘F" : "Ctrl+Shift+F",
    },
    {
      icon: Globe,
      id: "browser",
      label: t("workbench.tab_browser"),
      shortcut: isMac ? "⇧⌘B" : "Ctrl+Shift+B",
    },
  ];
  // 终端只在桌面 App 提供，排在文件之后。
  if (isTerminalDesktopRuntime()) {
    actions.splice(1, 0, {
      icon: Terminal,
      id: "terminal",
      label: t("workbench.tab_terminal"),
      shortcut: isMac ? "⌘J" : "Ctrl+J",
    });
  }
  // 主窗口与项目的后台任务、产出与定时排在前面：常驻对话语境下它们比底层工具更常用。
  if (options.hasTasks) {
    actions.unshift(
      { icon: ListChecks, id: "tasks", label: t("thread.tab") },
      { icon: Package, id: "deliverables", label: t("deliverables.tab") },
    );
  }
  if (options.hasScheduled) {
    actions.push({ icon: CalendarClock, id: "scheduled", label: t("project.tab_scheduled") });
  }
  if (options.hasWorkGraph) {
    actions.push({ icon: Workflow, id: "workgraph", label: t("room.workgraph") });
  }
  if (options.hasSubagentTasks) {
    actions.push({ icon: Bot, id: "subagents", label: t("workbench.tab_subagents") });
  }
  return actions;
}
