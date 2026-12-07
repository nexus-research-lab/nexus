// INPUT: 一条消息可用的微型图标动作（复制、编辑、分支、详情等）与摆放位置。
// OUTPUT: 可悬停设备上悬停 / 键盘聚焦才显现的工具条：默认浮在所属 `group` 消息右上角；
//         消息头右侧已有动作（如 Room 的 Thread）时排进消息头行内，不盖住那些动作。触屏留在原位常显。
// POS: User / Assistant 共用的消息动作浮层；几何与显隐由 `.nexus-chat-hover-toolbar` 配方持有，不拥有任何动作状态。
import type { ReactNode } from "react";

export type MessageHoverToolbarPlacement = "float" | "header";

export function MessageHoverToolbar({
  children,
  placement = "float",
}: {
  children: ReactNode;
  placement?: MessageHoverToolbarPlacement;
}) {
  return (
    <div
      className="nexus-chat-hover-toolbar ml-auto flex w-fit shrink-0 items-center gap-1 text-(--text-muted)"
      data-message-hover-toolbar
      data-placement={placement}
    >
      {children}
    </div>
  );
}
