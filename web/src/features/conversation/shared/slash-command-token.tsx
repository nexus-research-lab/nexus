/**
 * INPUT: Slash 指令名称与 Composer/消息显示位置。
 * OUTPUT: 不接管交互、无底色无描边、随正文排版的主色命令文字；前导 `/` 降低一档强调。
 * POS: Slash 指令在输入镜像与用户消息中的共享视觉原语。
 */
import type { ReactNode } from "react";

import { cn } from "@/shared/ui/class-name";

export function SlashCommandToken({
  children,
  variant = "message",
}: {
  children: ReactNode;
  variant?: "composer" | "message";
}) {
  const text = readPlainText(children);
  return (
    <span
      className={cn(
        "text-primary",
        // 输入镜像必须与 textarea 字形逐字对齐，不能改变字重或字号。
        variant === "message" && "font-medium",
      )}
      data-slash-command-token="true"
    >
      {text?.startsWith("/") ? (
        <>
          <span className="opacity-55">/</span>
          {text.slice(1)}
        </>
      ) : children}
    </span>
  );
}

/** Markdown 链接槽会把文字包成单元素数组；只有纯文字时才拆出前导 `/`。 */
function readPlainText(children: ReactNode): string | null {
  if (typeof children === "string") return children;
  if (Array.isArray(children) && children.length === 1 && typeof children[0] === "string") {
    return children[0];
  }
  return null;
}
