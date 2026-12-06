/**
 * INPUT: 对话宿主声明的呈现方式与线程打开命令。
 * OUTPUT: `ConversationPresentationContext` 与 `useConversationPresentation`；缺省为开发态呈现、不能打开线程、线程作用域为主窗口。
 * POS: 个人助理呈现（主窗口、项目对话与两者的后台任务：隐藏管道工具行、遥测底栏与开发态 Composer 控件，流内任务卡可点开）的唯一开关；
 *      由 DM 面板按 Props 提供，消息与 Composer 子树只读，不在各层透传。
 */
import { createContext, useContext } from "react";

import type { ThreadScope } from "@/types/conversation/conversation";

export interface ConversationPresentation {
  /** 主窗口、项目对话与它们的后台任务：个人助理呈现。普通 Agent DM 与 Room 保持开发态。 */
  personal: boolean;
  /** 前厅（主窗口与项目协调者）不显示过程（工具、思考、中间叙述、系统事件）；后台任务详情保留过程，便于查看它怎么做的。 */
  hideProcess?: boolean;
  /** 主智能体常驻对话（含项目线程）不显示系统事件（自动审核、长期记忆、状态更新、重试等），进展由活动行与清单表达。 */
  hideSystemEvents?: boolean;
  /** 打开一条后台任务（右侧任务面板）；缺省时任务卡不可点。 */
  onOpenThread?: (threadId: string) => void;
  /** 本对话所属的线程作用域：流内任务卡读哪份任务快照、转发气泡标「主窗口」还是「项目对话」；缺省为主窗口。 */
  threadScope?: ThreadScope;
}

const DEFAULT_PRESENTATION: ConversationPresentation = Object.freeze({ personal: false });

export const ConversationPresentationContext = createContext<ConversationPresentation>(DEFAULT_PRESENTATION);

export function useConversationPresentation(): ConversationPresentation {
  return useContext(ConversationPresentationContext);
}
