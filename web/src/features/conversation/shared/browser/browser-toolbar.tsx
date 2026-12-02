// INPUT: 当前浏览器导航态（地址、前进/后退/加载状态、引擎模式）与交互回调。
// OUTPUT: 40px 语义化工作台浏览器工具栏（导航控制、可编辑 Omnibox、复制、清理与系统浏览器打开）。
// POS: 工作台浏览器顶部控制条；只负责展示与派发命令，不持有导航栈或引擎实例。

"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Lock,
  RotateCw,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import { isLoopbackUrl } from "./browser-url-model";

interface BrowserToolbarProps {
  autoFocusAddress?: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  currentUrl: string;
  engineMode: "iframe" | "native";
  isLoading: boolean;
  onClearData?: () => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onOpenExternal: () => void;
  onReload: () => void;
  onStop?: () => void;
  onSubmitUrl: (rawUrl: string) => void;
}

export function BrowserToolbar({
  autoFocusAddress = false,
  canGoBack,
  canGoForward,
  currentUrl,
  engineMode,
  isLoading,
  onClearData,
  onGoBack,
  onGoForward,
  onOpenExternal,
  onReload,
  onStop,
  onSubmitUrl,
}: BrowserToolbarProps) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [addressDraft, setAddressDraft] = useState(currentUrl);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setAddressDraft(currentUrl);
  }, [currentUrl]);

  useEffect(() => {
    if (!autoFocusAddress) return;
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [autoFocusAddress]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmitUrl(addressDraft);
  };

  const handleCopyUrl = () => {
    if (!currentUrl || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    void navigator.clipboard.writeText(currentUrl).then(() => {
      setCopied(true);
    }).catch(() => undefined);
  };

  const isHttps = currentUrl.startsWith("https://");
  const isLoopback = currentUrl ? isLoopbackUrl(currentUrl) : false;

  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b divider-subtle px-2">
      <div className="flex shrink-0 items-center gap-0.5">
        <UiIconButton
          aria-label={t("workbench.browser_back")}
          disabled={!canGoBack}
          focusInset
          onClick={onGoBack}
          size="xs"
          tooltip={t("workbench.browser_back")}
          variant="ghost"
        >
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
        </UiIconButton>
        <UiIconButton
          aria-label={t("workbench.browser_forward")}
          disabled={!canGoForward}
          focusInset
          onClick={onGoForward}
          size="xs"
          tooltip={t("workbench.browser_forward")}
          variant="ghost"
        >
          <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
        </UiIconButton>
        {isLoading && onStop ? (
          <UiIconButton
            aria-label={t("workbench.browser_stop")}
            focusInset
            onClick={onStop}
            size="xs"
            tooltip={t("workbench.browser_stop")}
            variant="ghost"
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
          </UiIconButton>
        ) : (
          <UiIconButton
            aria-label={t("workbench.browser_reload")}
            disabled={!currentUrl}
            focusInset
            onClick={onReload}
            size="xs"
            tooltip={t("workbench.browser_reload")}
            variant="ghost"
          >
            <RotateCw
              aria-hidden="true"
              className={cn("h-3.5 w-3.5", isLoading && "animate-spin")}
            />
          </UiIconButton>
        )}
      </div>

      <form className="min-w-0 flex-1" onSubmit={handleSubmit}>
        <div className="flex h-7 items-center gap-1.5 rounded-md border border-(--surface-control-border) bg-(--surface-control-field-background) px-2 transition-colors focus-within:border-(--ring)">
          {isHttps ? (
            <Lock
              aria-hidden="true"
              className="h-3 w-3 shrink-0 text-(--icon-muted)"
            />
          ) : (
            <Globe
              aria-hidden="true"
              className={cn(
                "h-3 w-3 shrink-0",
                isLoopback ? "text-(--brand-action)" : "text-(--icon-muted)",
              )}
            />
          )}
          <input
            ref={inputRef}
            aria-label={t("workbench.browser_url_label")}
            className={cn(
              "min-w-0 flex-1 bg-transparent outline-none placeholder:text-(--text-muted)",
              getUiTypographyClassName({ role: "metadata", tone: "default" }),
            )}
            onChange={(event) => setAddressDraft(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setAddressDraft(currentUrl);
                event.currentTarget.blur();
              }
            }}
            placeholder={t("workbench.browser_url_placeholder")}
            spellCheck={false}
            type="text"
            value={addressDraft}
          />
        </div>
      </form>

      <div className="flex shrink-0 items-center gap-0.5">
        <UiIconButton
          aria-label={t(copied ? "workbench.browser_copied" : "workbench.browser_copy_url")}
          disabled={!currentUrl}
          focusInset
          onClick={handleCopyUrl}
          size="xs"
          tooltip={t(copied ? "workbench.browser_copied" : "workbench.browser_copy_url")}
          variant="ghost"
        >
          {copied ? (
            <Check aria-hidden="true" className="h-3.5 w-3.5 text-(--success)" />
          ) : (
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
          )}
        </UiIconButton>
        {engineMode === "native" && onClearData ? (
          <UiIconButton
            aria-label={t("workbench.browser_clear_data")}
            disabled={!currentUrl}
            focusInset
            onClick={onClearData}
            size="xs"
            tooltip={t("workbench.browser_clear_data")}
            variant="ghost"
          >
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          </UiIconButton>
        ) : null}
        <UiIconButton
          aria-label={t("workbench.browser_open_external")}
          disabled={!currentUrl}
          focusInset
          onClick={onOpenExternal}
          size="xs"
          tooltip={t("workbench.browser_open_external")}
          variant="ghost"
        >
          <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
        </UiIconButton>
      </div>
    </div>
  );
}
