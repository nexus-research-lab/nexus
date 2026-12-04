/**
 * INPUT: 一轮开始的时间（与上一轮隔得够久时由 Feed 模型给出）与当前语言。
 * OUTPUT: 居中时间、两侧波浪线的消息分段线，如「今天 09:43」「昨天 23:59」「12月3日 23:59」。
 * POS: DM / 主窗口 / 任务详情消息流里按时间划分对话的唯一分隔线。
 */
import { useI18n } from "@/shared/i18n/i18n-context";
import { getIntlLocale, type Locale } from "@/shared/i18n/locale-settings";

const DAY_MS = 24 * 60 * 60 * 1000;

export function ConversationTimeDivider({ timestamp }: { timestamp: number }) {
  const { locale, t } = useI18n();
  const label = formatConversationDividerTime(timestamp, locale, t);
  return (
    <div
      aria-label={label}
      className="flex items-center gap-3 pb-3 pt-1 text-xs text-(--text-soft)"
      data-conversation-time-divider
      role="separator"
    >
      <span aria-hidden="true" className="nexus-chat-time-divider-wave h-1.5 flex-1" />
      <span className="shrink-0 tabular-nums">{label}</span>
      <span aria-hidden="true" className="nexus-chat-time-divider-wave h-1.5 flex-1" />
    </div>
  );
}

function formatConversationDividerTime(
  timestamp: number,
  locale: Locale,
  t: ReturnType<typeof useI18n>["t"],
): string {
  const intlLocale = getIntlLocale(locale);
  const date = new Date(timestamp);
  const time = date.toLocaleTimeString(intlLocale, { hour: "2-digit", minute: "2-digit" });
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const dayDelta = Math.floor((startOfToday.getTime() - startOfDay(date)) / DAY_MS);
  if (dayDelta === 0) return t("message.time_divider_today", { time });
  if (dayDelta === 1) return t("message.time_divider_yesterday", { time });
  const sameYear = date.getFullYear() === startOfToday.getFullYear();
  const day = date.toLocaleDateString(intlLocale, {
    ...(sameYear ? {} : { year: "numeric" }),
    month: "short",
    day: "numeric",
  });
  return `${day} ${time}`;
}

function startOfDay(date: Date): number {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy.getTime();
}
