"use client";

import { useMemo } from "react";

import { ConversationPresentationContext } from "@/features/conversation/shared/conversation-presentation";

import { useDmChatPanelModel } from "./controller/use-dm-chat-panel-model";
import { DmChatPanelView } from "./view/dm-chat-panel-view";
import type { DmChatPanelProps } from "./view/dm-chat-panel-view-model";

export type { DmChatPanelProps, DmEmbeddedEditorIntroduction } from "./view/dm-chat-panel-view-model";

/** DM 入口只连接控制器与视图，并把宿主声明的呈现方式交给消息与 Composer 子树。 */
export function DmChatPanel(props: DmChatPanelProps) {
  const model = useDmChatPanelModel(props);
  const { hideProcess = false, hideSystemEvents = false, onOpenThread, personal = false, threadScope } = props;
  const presentation = useMemo(
    () => ({ hideProcess, hideSystemEvents, onOpenThread, personal, threadScope }),
    [hideProcess, hideSystemEvents, onOpenThread, personal, threadScope],
  );
  return (
    <ConversationPresentationContext.Provider value={presentation}>
      <DmChatPanelView model={model} />
    </ConversationPresentationContext.Provider>
  );
}
