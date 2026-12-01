// INPUT: 浏览器标签的初始目标信息。
// OUTPUT: Phase 4 接入前的诚实浏览器工作台占位面（不伪造假浏览器状态）。
// POS: 工作台 Browser 过渡挂载点，Phase 4 替换成真实浏览器面板。

"use client";

import { ExternalLink, Globe } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { UiButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

export function WorkbenchBrowserPlaceholder({
  url,
}: {
  url: string;
}) {
  const { t } = useI18n();
  const safeExternalUrl = /^https?:\/\//i.test(url) ? url : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-8 text-center">
      <div className="flex max-w-sm flex-col items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-md bg-(--surface-interactive-hover-background) text-(--icon-default)">
          <Globe aria-hidden="true" className="h-4 w-4" />
        </div>
        <div className="space-y-1">
          <h3 className={getUiTypographyClassName({ role: "sectionTitle", tone: "strong" })}>
            {t("workbench.browser_coming_title")}
          </h3>
          <p className={getUiTypographyClassName({ role: "supporting", tone: "muted" })}>
            {t("workbench.browser_coming_description")}
          </p>
          {safeExternalUrl ? (
            <p className={cn("break-all font-mono", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
              {safeExternalUrl}
            </p>
          ) : null}
        </div>
        {safeExternalUrl ? (
          <UiButton
            onClick={() => window.open(safeExternalUrl, "_blank", "noopener,noreferrer")}
            size="sm"
            variant="outline"
          >
            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
            {t("workbench.browser_open_external")}
          </UiButton>
        ) : null}
      </div>
    </div>
  );
}
