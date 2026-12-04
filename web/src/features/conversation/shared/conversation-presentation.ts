/**
 * INPUT: 对话宿主声明的呈现方式与线程打开命令。
 * OUTPUT: `ConversationPresentationContext` 与 `useConversationPresentation`；缺省为开发态呈现、不能打开线程。
 * POS: 主窗口个人助理呈现（隐藏管道工具行、遥测底栏与开发态 Composer 控件，流内任务卡可点开）的唯一开关；
 *      由 DM 面板按 Props 提供，消息与 Composer 子树只读，不在各层透传。
 */
import { createContext, useContext } from "react";

export interface ConversationPresentation {
  /** 主窗口与它的后台任务：个人助理呈现。普通 Agent DM 与 Room 保持开发态。 */
  personal: boolean;
  /** 只有主窗口本身不显示过程（工具、思考、中间叙述）；后台任务详情保留过程，便于查看它怎么做的。 */
  hideProcess?: boolean;
  /** 打开一条主窗口后台任务（右侧任务面板）；缺省时任务卡不可点。 */
  onOpenThread?: (threadId: string) => void;
}

const DEFAULT_PRESENTATION: ConversationPresentation = Object.freeze({ personal: false });

export const ConversationPresentationContext = createContext<ConversationPresentation>(DEFAULT_PRESENTATION);

export function useConversationPresentation(): ConversationPresentation {
  return useContext(ConversationPresentationContext);
}
