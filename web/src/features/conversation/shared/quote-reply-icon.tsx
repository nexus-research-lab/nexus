/**
 * INPUT: 尺寸与颜色类名。
 * OUTPUT: 描边空心的粗回复箭头，继承 currentColor。
 * POS: 「引用到聊天」的共享图标：终端发送按钮与 Composer 引用条共用，保持同一视觉。
 */
import { cn } from "@/shared/ui/class-name";

export function QuoteReplyIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={cn("shrink-0", className)}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.75}
      viewBox="0 0 24 24"
    >
      <path d="M10 9V5.5L3.5 12l6.5 6.5V15c4.6 0 7.9 1.4 10.5 4.5C19.6 14.2 16.4 9.6 10 9Z" />
    </svg>
  );
}
