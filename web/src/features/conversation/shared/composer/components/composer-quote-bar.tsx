/**
 * INPUT: 当前草稿的引用片段与清除动作。
 * OUTPUT: 输入壳顶部的单行引用条：回复图标、引号包裹的首行摘要（超出省略）与移除按钮。
 * POS: Composer 草稿引用片段的唯一展示位置；正文拼接由消息提交控制器负责。
 */
import { X } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { UiIconButton } from "@/shared/ui/button/button";

import { QuoteReplyIcon } from "../../quote-reply-icon";

export function ComposerQuoteBar({
  onClear,
  quote,
}: {
  onClear: () => void;
  quote: string | null;
}) {
  const { t } = useI18n();
  const summary = quote?.replace(/\s+/gu, " ").trim();
  if (!summary) {
    return null;
  }
  const removeLabel = t("composer.remove_quote");
  return (
    <div className="px-2 pt-2" data-composer-quote="true">
      <div className="flex min-w-0 items-center gap-2 radius-control-sm bg-(--surface-muted-background) py-1.5 pl-2.5 pr-1 text-sm text-(--text-muted)">
        <QuoteReplyIcon className="h-4 w-4 text-(--icon-muted)" />
        <span className="min-w-0 flex-1 truncate" title={quote ?? undefined}>
          “{summary}”
        </span>
        <UiIconButton
          aria-label={removeLabel}
          onClick={onClear}
          size="xs"
          tooltip={removeLabel}
          variant="ghost"
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
        </UiIconButton>
      </div>
    </div>
  );
}
