/**
 * INPUT: 空会话身份、会话类型、可选的宿主语境介绍与建议文本选择动作。
 * OUTPUT: 居中的静态介绍与快捷建议，捕获建议发送失败并交给宿主诊断；主智能体只显示标题，起手建议由首页启动台提供；DM 头像离场时把位置交给顶栏头像接力。
 * 主智能体仍用默认 Nexus 头像时，中央改为放大的 Nexus 状态视频头像。
 * 宿主（如 Project 协调者）提供 `content` 时改为该语境的标题、一句说明和一行紧凑建议，不显示头像、不参与头像接力。
 * POS: DM/Room canonical timeline 为空时的前端展示，不创建消息或 runtime round。
 */
"use client";

import {
  type LucideIcon,
  Clock3,
  FilePenLine,
  ListChecks,
  Plug,
  UsersRound,
  Workflow,
} from "lucide-react";

import { useRef } from "react";

import { notifyDesktopDiagnostic } from "@/config/desktop-runtime";
import { useRecordIdentityAvatarDeparture } from "@/features/conversation/shared/identity-avatar-handoff";
import { usesNexusMotionAvatar } from "@/features/conversation/shared/nexus-avatar/nexus-avatar-clips";
import { NexusMotionAvatar } from "@/features/conversation/shared/nexus-avatar/nexus-motion-avatar";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiButton } from "@/shared/ui/button/button";
import { UiAgentAvatar } from "@/shared/ui/display/avatar";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

/** 宿主语境的空态：标题与说明说清在哪里工作，建议以短标签展示、以完整提示发送。 */
export interface ConversationIntroductionContent {
  description?: string;
  suggestions: ReadonlyArray<{ icon: LucideIcon; label: string; prompt: string }>;
  title: string;
}

interface ConversationEmptyIntroductionProps {
  agentAvatar?: string | null;
  agentName?: string | null;
  content?: ConversationIntroductionContent | null;
  /** DM 的 exact 会话；提供时首条输入后中央头像飞入顶栏。 */
  conversationId?: string | null;
  isMain?: boolean;
  kind: "dm" | "room";
  onSelect: (prompt: string) => void | Promise<void>;
}

const EMPTY_SUGGESTIONS = {
  main: [],
  agent: [
    { icon: FilePenLine, key: "conversation.empty_agent_workspace" },
    { icon: Plug, key: "conversation.empty_agent_capabilities" },
    { icon: Workflow, key: "conversation.empty_agent_workgraph" },
    { icon: Clock3, key: "conversation.empty_agent_automation" },
  ],
  room: [
    { icon: UsersRound, key: "conversation.empty_room_collaborate" },
    { icon: ListChecks, key: "conversation.empty_room_delegate" },
    { icon: FilePenLine, key: "conversation.empty_room_workspace" },
    { icon: Workflow, key: "conversation.empty_room_workgraph" },
  ],
} as const;

export function ConversationEmptyIntroduction({
  agentAvatar,
  agentName,
  content,
  conversationId,
  isMain = false,
  kind,
  onSelect,
}: ConversationEmptyIntroductionProps) {
  const { t } = useI18n();
  const avatarRef = useRef<HTMLDivElement>(null);
  useRecordIdentityAvatarDeparture(kind === "dm" && !content ? conversationId : null, avatarRef);
  const name = agentName?.trim() || "Nexus";
  const variant = kind === "room" ? "room" : isMain ? "main" : "agent";
  const title = variant === "room"
    ? t("conversation.empty_room_title")
    : variant === "main"
    ? t("conversation.empty_main_title")
    : t("conversation.empty_dm_title", { name });

  const selectSuggestion = async (prompt: string) => {
    try {
      await onSelect(prompt);
    } catch (error) {
      // 发送层负责可靠性提示和消息保留；快捷入口只收口事件 Promise。
      console.error("[ConversationEmptyIntroduction] 快捷建议发送失败", error);
      notifyDesktopDiagnostic("conversation.suggestion_failed", { kind }, error);
    }
  };

  if (content) {
    return <HostIntroduction content={content} onSelect={selectSuggestion} />;
  }

  return (
    <section
      aria-label={title}
      className="flex min-h-[22rem] flex-1 items-center justify-center px-3 py-10 sm:py-12"
      data-conversation-empty-introduction
    >
      <div className="w-full max-w-[46rem]">
        {kind === "dm" ? (
          <div className="mb-5 flex justify-center">
            <div ref={avatarRef}>
              {usesNexusMotionAvatar(isMain, agentAvatar)
                ? <NexusMotionAvatar name={name} size="2xl" />
                : <UiAgentAvatar avatar={agentAvatar} name={name} size="lg" />}
            </div>
          </div>
        ) : null}
        <h2 className={`mx-auto max-w-[32rem] text-balance text-center ${getUiTypographyClassName({
          role: "featureTitle",
          tone: "strong",
          weight: "medium",
        })}`}>
          {title}
        </h2>
        {EMPTY_SUGGESTIONS[variant].length > 0 ? (
        <div className="mt-8 grid gap-2 sm:grid-cols-2">
          {EMPTY_SUGGESTIONS[variant].map(({ icon: Icon, key }) => {
            const label = t(key);
            return (
              <UiButton
                className="group w-full justify-start gap-3 text-left"
                key={key}
                onClick={() => { void selectSuggestion(label); }}
                size="lg"
                variant="outline"
              >
                <Icon className="h-4 w-4 shrink-0 text-(--icon-muted) transition-colors group-hover:text-(--text-default)" />
                <span className={`min-w-0 truncate ${getUiTypographyClassName({
                  role: "supporting",
                  tone: "default",
                })}`}>
                  {label}
                </span>
              </UiButton>
            );
          })}
        </div>
        ) : null}
      </div>
    </section>
  );
}

function HostIntroduction({
  content,
  onSelect,
}: {
  content: ConversationIntroductionContent;
  onSelect: (prompt: string) => Promise<void>;
}) {
  return (
    <section
      aria-label={content.title}
      className="flex min-h-[22rem] flex-1 items-center justify-center px-3 py-10 sm:py-12"
      data-conversation-empty-introduction
    >
      <div className="flex w-full max-w-[40rem] flex-col items-center gap-3 text-center">
        <h2 className={`max-w-[32rem] text-balance ${getUiTypographyClassName({
          role: "featureTitle",
          tone: "strong",
          weight: "medium",
        })}`}>
          {content.title}
        </h2>
        {content.description ? (
          <p className={`max-w-[32rem] text-balance break-words ${getUiTypographyClassName({ role: "supporting", tone: "muted" })}`}>
            {content.description}
          </p>
        ) : null}
        {content.suggestions.length > 0 ? (
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {content.suggestions.map(({ icon: Icon, label, prompt }) => (
              <UiButton
                key={label}
                onClick={() => { void onSelect(prompt); }}
                size="sm"
                variant="surface"
              >
                <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-(--icon-muted)" />
                {label}
              </UiButton>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
