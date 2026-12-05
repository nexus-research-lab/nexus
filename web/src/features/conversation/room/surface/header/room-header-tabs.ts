import { Bot, FolderTree, Workflow, type LucideIcon } from "lucide-react";

import { CONVERSATION_TOUR_ANCHORS } from "@/features/onboarding/tours/conversation-tour";
import type { I18nContextValue } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";

export type RoomSurfaceTabKey =
  | "chat"
  | "workgraph"
  | "workspace"
  | "subagents";

export interface RoomHeaderTab {
  anchor?: string;
  icon: LucideIcon;
  key: RoomSurfaceTabKey;
  label: string;
}

interface RoomHeaderTabDefinition extends Omit<RoomHeaderTab, "label"> {
  labelKey: TranslationKey;
}

const ROOM_HEADER_TAB_DEFINITIONS: readonly RoomHeaderTabDefinition[] = [
  {
    icon: Workflow,
    key: "workgraph",
    labelKey: "room.workgraph",
  },
  {
    icon: Bot,
    key: "subagents",
    labelKey: "subagents.label",
  },
  {
    anchor: CONVERSATION_TOUR_ANCHORS.tab_workspace,
    icon: FolderTree,
    key: "workspace",
    labelKey: "login.intro_workspace_title",
  },
];

/** 只有工作图与子智能体会因当前会话没有内容而隐藏；缺省视为可用。 */
export type RoomHeaderTabAvailability = Partial<Record<"workgraph" | "subagents", boolean>>;

export function buildRoomHeaderTabs(
  t: I18nContextValue["t"],
  options: {
    activeTab?: RoomSurfaceTabKey;
    availability?: RoomHeaderTabAvailability;
    mainAgent?: boolean;
    /** 桌面工作台模式由独立工作台开关承载文件/终端/浏览器，顶栏只保留活跃的工作图与子任务快捷入口。 */
    workbenchMode?: boolean;
  } = {},
): RoomHeaderTab[] {
  return ROOM_HEADER_TAB_DEFINITIONS
    .filter((tab) => {
      if (options.mainAgent) {
        return !options.workbenchMode && tab.key === "workspace";
      }
      if (options.workbenchMode && tab.key === "workspace") {
        return false;
      }
      return true;
    })
    .filter((tab) => {
      if (tab.key !== "workgraph" && tab.key !== "subagents") return true;
      // 已打开的面板保留入口，否则用户无法从 Header 识别当前状态。
      return options.availability?.[tab.key] !== false || options.activeTab === tab.key;
    })
    .map(({ labelKey, ...tab }) => ({
      ...tab,
      label: t(labelKey),
    }));
}
