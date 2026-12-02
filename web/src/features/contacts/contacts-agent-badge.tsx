/**
 * INPUT: 一位 Agent 的身份内容，以及打开详情的主动作和卡片下方的次动作。
 * OUTPUT: 挂绳工牌形态的目录卡：整张工牌是唯一的详情入口，次动作在工牌下方独立命中；悬停或键盘聚焦时轻轻摆一下并上提。
 * POS: 联系人管理目录网格的身份表面；挂绳、卡套、卡纸与动效几何由同名 CSS 独占，内容排版仍复用公共 Typography 与 Avatar。
 */
"use client";

import type { ReactNode } from "react";

import { UiButton } from "@/shared/ui/button/button";

import "./contacts-agent-badge.css";

interface ContactsAgentBadgeProps {
  /** 工牌下方的独立动作（例如聊天）；不放进卡纸，避免与整卡主动作嵌套。 */
  action: ReactNode;
  /** 卡纸正文：头像、名称与说明。 */
  children: ReactNode;
  onOpen: () => void;
  openLabel: string;
}

export function ContactsAgentBadge({
  action,
  children,
  onOpen,
  openLabel,
}: ContactsAgentBadgeProps) {
  return (
    <article className="contacts-agent-badge">
      <div className="contacts-agent-badge-hanger">
        <span aria-hidden className="contacts-agent-badge-strap" />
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
          <div className="contacts-agent-badge-paper">{children}</div>
        </div>
      </div>
      <div className="contacts-agent-badge-action">{action}</div>
    </article>
  );
}
