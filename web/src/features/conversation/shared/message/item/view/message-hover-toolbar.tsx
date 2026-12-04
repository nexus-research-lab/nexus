// INPUT: 一条消息可用的微型图标动作（复制、编辑、分支、详情等）。
// OUTPUT: 可悬停设备上悬停 / 键盘聚焦时浮在所属 `group` 消息右上角的工具条；触屏留在正文下方常显。
// POS: User / Assistant 共用的消息动作浮层；几何与显隐由 `.nexus-chat-hover-toolbar` 配方持有，不拥有任何动作状态。
import type { ReactNode } from "react";

export function MessageHoverToolbar({ children }: { children: ReactNode }) {
  return (
    <div
      className="nexus-chat-hover-toolbar ml-auto flex w-fit shrink-0 items-center gap-0.5 text-(--text-muted)"
      data-message-hover-toolbar
    >
      {children}
    </div>
  );
}
