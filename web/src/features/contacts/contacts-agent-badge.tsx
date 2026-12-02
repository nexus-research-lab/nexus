/**
 * INPUT: 一位 Agent 的身份内容、稳定标识、入职时间与目录编号，以及打开详情的主动作和卡片下方的次动作。
 * OUTPUT: 挂绳工牌形态的目录卡：整张工牌是唯一的详情入口，次动作在工牌下方独立命中；静止时按 Agent 标识轻微歪挂，悬停或键盘聚焦时回正并轻微上提。
 * POS: 联系人管理目录网格的身份表面；挂绳、卡套、卡纸与动效几何由同名 CSS 独占，内容排版仍复用公共 Typography 与 Avatar。
 */
"use client";

import type { CSSProperties, ReactNode } from "react";

import { UiButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import "./contacts-agent-badge.css";

/** 工牌抬头是品牌装饰，不随界面语言切换，也不进入可访问名称。 */
const BADGE_HEADING = "NEXUS / TEAM MEMBER";
/** 静止歪挂角度上限；保持在能被察觉、但不影响阅读的范围内。 */
const BADGE_MAX_TILT_DEG = 1.6;

interface ContactsAgentBadgeProps {
  /** 工牌下方的独立动作（例如聊天）；不放进卡纸，避免与整卡主动作嵌套。 */
  action: ReactNode;
  /** 卡纸正文：头像、名称、说明与必要元信息。 */
  children: ReactNode;
  /** 卡纸页脚左侧文字，例如入职时间；为空时只保留编号。 */
  footnote: string | null;
  onOpen: () => void;
  openLabel: string;
  /** 目录内从 1 开始的稳定编号。 */
  serial: number;
  /** 决定静止歪挂方向与角度的稳定种子。 */
  tiltSeed: string;
}

export function ContactsAgentBadge({
  action,
  children,
  footnote,
  onOpen,
  openLabel,
  serial,
  tiltSeed,
}: ContactsAgentBadgeProps) {
  const style = { "--contacts-badge-tilt": `${getBadgeTilt(tiltSeed)}deg` } as CSSProperties;
  const microClassName = cn("contacts-agent-badge-micro", getUiTypographyClassName({ role: "metadata", tone: "muted" }));
  return (
    <article className="contacts-agent-badge" style={style}>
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

/** 同一 Agent 在每次渲染中保持同一歪挂角度；零附近的结果推开，避免几张卡看起来“没挂好”。 */
function getBadgeTilt(seed: string): number {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  const unit = (hash % 1000) / 999;
  const magnitude = 0.6 + unit * (BADGE_MAX_TILT_DEG - 0.6);
  return Number(((hash & 1) === 0 ? magnitude : -magnitude).toFixed(2));
}

function formatBadgeSerial(serial: number): string {
  return `No.${String(Math.max(1, serial)).padStart(3, "0")}`;
}
