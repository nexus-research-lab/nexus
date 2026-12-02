/**
 * INPUT: 一位 Agent 的头像与名称、入职时间与目录编号，以及打开详情的主动作和卡片下方的次动作。
 * OUTPUT: 挂绳工牌形态的目录卡：整张工牌是唯一的详情入口，次动作在工牌下方独立命中；工牌始终挂正，悬停或键盘聚焦时轻微上提。
 * POS: 联系人管理目录网格的身份表面；挂绳、卡套、卡纸与动效几何由同名 CSS 独占，内容排版仍复用公共 Typography 与 Avatar。
 */
"use client";

import type { ReactNode } from "react";

import { UiButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import "./contacts-agent-badge.css";

/** 工牌抬头是品牌装饰，不随界面语言切换，也不进入可访问名称。 */
const BADGE_HEADING = "NEXUS / TEAM MEMBER";

interface ContactsAgentBadgeProps {
  /** 工牌下方的独立动作（例如聊天）；不放进卡纸，避免与整卡主动作嵌套。 */
  action: ReactNode;
  /** 卡纸正文：头像与名称。 */
  children: ReactNode;
  /** 卡纸页脚左侧文字，例如入职时间；为空时只保留编号。 */
  footnote: string | null;
  onOpen: () => void;
  openLabel: string;
  /** 目录内从 1 开始的稳定编号。 */
  serial: number;
}

export function ContactsAgentBadge({
  action,
  children,
  footnote,
  onOpen,
  openLabel,
  serial,
}: ContactsAgentBadgeProps) {
  const microClassName = cn("contacts-agent-badge-micro", getUiTypographyClassName({ role: "metadata", tone: "muted" }));
  return (
    <article className="contacts-agent-badge">
      <div className="contacts-agent-badge-hanger">
        <span aria-hidden className="contacts-agent-badge-strap" />
        <span aria-hidden className="contacts-agent-badge-clip" />
        <div className="contacts-agent-badge-sleeve">
          <UiButton
            aria-label={openLabel}
            className="contacts-agent-badge-open"
            onClick={onOpen}
            variant="ghost"
          >
            <span className="sr-only">{openLabel}</span>
          </UiButton>
          <span aria-hidden className="contacts-agent-badge-slot" />
          <div className="contacts-agent-badge-paper">
            <p aria-hidden className={cn(microClassName, "text-center")}>{BADGE_HEADING}</p>
            <div className="flex w-full min-w-0 flex-1 flex-col items-center pt-2.5 text-center">
              {children}
            </div>
            <div className={cn("contacts-agent-badge-footer", microClassName)}>
              <span className="min-w-0 truncate">{footnote}</span>
              <span aria-hidden className="shrink-0">{formatBadgeSerial(serial)}</span>
            </div>
          </div>
        </div>
      </div>
      <div className="contacts-agent-badge-action">{action}</div>
    </article>
  );
}

function formatBadgeSerial(serial: number): string {
  return `No.${String(Math.max(1, serial)).padStart(3, "0")}`;
}
