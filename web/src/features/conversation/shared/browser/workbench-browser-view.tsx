// INPUT: 浏览器标签 ID、初始 URL、面板可见态与标签元数据回调。
// OUTPUT: 双引擎内置浏览器视图（桌面原生隔离 WKWebView/WebView2 优先，Web 或旧版宿主自动回落安全 iframe）。
// POS: 右侧工作台 Browser 业务面；仅在 Browser 标签打开时懒加载，原生子视图自动跟随视口矩形与弹窗遮挡。

"use client";

import { AlertCircle, ExternalLink, Globe, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { isDesktopRuntime } from "@/config/desktop-runtime";
import {
  canUseDesktopBrowserPane,
  clearDesktopBrowserPaneData,
  createDesktopBrowserPane,
  destroyDesktopBrowserPane,
  goBackDesktopBrowserPane,
  goForwardDesktopBrowserPane,
  isDesktopBridgeAvailable,
  navigateDesktopBrowserPane,
  openDesktopExternalURL,
  reloadDesktopBrowserPane,
  setDesktopBrowserPaneBounds,
  setDesktopBrowserPaneVisible,
  stopDesktopBrowserPane,
  subscribeDesktopBrowserPaneState,
  type DesktopBrowserBounds,
} from "@/lib/desktop-bridge";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiButton, UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import { BrowserToolbar } from "./browser-toolbar";
import {
  deriveBrowserTabTitle,
  isLoopbackUrl,
  normalizeBrowserUrl,
  WORKBENCH_BROWSER_QUICK_TARGETS,
} from "./browser-url-model";

const MODAL_OCCLUSION_SELECTOR = '[role="dialog"], [role="alertdialog"], [data-modal-root="true"]';
const IFRAME_SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-downloads";

interface WorkbenchBrowserViewProps {
  initialUrl: string;
  isVisible: boolean;
  onTabMetaChange?: (patch: { title?: string; url?: string }) => void;
  paneId: string;
}

function hasActiveModalOverlay(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  return document.querySelector(MODAL_OCCLUSION_SELECTOR) !== null;
}

function readViewportBounds(element: HTMLDivElement | null): DesktopBrowserBounds {
  if (!element) {
    return { height: 0, width: 0, x: 0, y: 0 };
  }
  const rect = element.getBoundingClientRect();
  return {
    height: Math.max(0, Math.round(rect.height)),
    width: Math.max(0, Math.round(rect.width)),
    x: Math.round(rect.left),
    y: Math.round(rect.top),
  };
}

export function WorkbenchBrowserView({
  initialUrl,
  isVisible,
  onTabMetaChange,
  paneId,
}: WorkbenchBrowserViewProps) {
  const { t } = useI18n();
  const normalizedInitialUrl = useMemo(() => normalizeBrowserUrl(initialUrl) ?? "", [initialUrl]);

  const [nativeFallback, setNativeFallback] = useState(false);
  const useNativeEngine = !nativeFallback && isDesktopRuntime() && canUseDesktopBrowserPane();
  const engineMode: "iframe" | "native" = useNativeEngine ? "native" : "iframe";

  const [iframeHistory, setIframeHistory] = useState<{ entries: string[]; index: number }>(() => ({
    entries: normalizedInitialUrl ? [normalizedInitialUrl] : [],
    index: normalizedInitialUrl ? 0 : -1,
  }));
  const [reloadKey, setReloadKey] = useState(0);
  const [currentUrl, setCurrentUrl] = useState(normalizedInitialUrl);
  const [isLoading, setIsLoading] = useState(Boolean(normalizedInitialUrl));
  const [nativeCanGoBack, setNativeCanGoBack] = useState(false);
  const [nativeCanGoForward, setNativeCanGoForward] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [invalidUrlNotice, setInvalidUrlNotice] = useState(false);
  const [dismissedEmbedHint, setDismissedEmbedHint] = useState(false);
  const [modalOccluded, setModalOccluded] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const nativeCreatedRef = useRef(false);
  const onTabMetaChangeRef = useRef(onTabMetaChange);
  onTabMetaChangeRef.current = onTabMetaChange;

  const commitMeta = useCallback((url: string, title?: string | null) => {
    onTabMetaChangeRef.current?.({
      title: deriveBrowserTabTitle(url, title),
      url,
    });
  }, []);

  // 初始 URL 存在时同步一次规范化的标题。
  useEffect(() => {
    if (!normalizedInitialUrl) return;
    commitMeta(normalizedInitialUrl);
  }, [commitMeta, normalizedInitialUrl]);

  const navigateToUrl = useCallback((rawInput: string) => {
    const normalized = normalizeBrowserUrl(rawInput);
    if (!normalized) {
      setInvalidUrlNotice(true);
      return;
    }
    setInvalidUrlNotice(false);
    setErrorMessage(null);
    setDismissedEmbedHint(false);
    setCurrentUrl(normalized);
    setIsLoading(true);
    commitMeta(normalized);

    if (engineMode === "native") {
      if (nativeCreatedRef.current) {
        void navigateDesktopBrowserPane(paneId, normalized).catch(() => {
          setNativeFallback(true);
        });
      }
      return;
    }

    setIframeHistory((prev) => {
      const sliced = prev.entries.slice(0, prev.index + 1);
      if (sliced[sliced.length - 1] === normalized) {
        return { entries: sliced, index: sliced.length - 1 };
      }
      const nextEntries = [...sliced, normalized];
      return { entries: nextEntries, index: nextEntries.length - 1 };
    });
  }, [commitMeta, engineMode, paneId]);

  const handleGoBack = useCallback(() => {
    if (engineMode === "native") {
      void goBackDesktopBrowserPane(paneId).catch(() => undefined);
      return;
    }
    if (iframeHistory.index <= 0) return;
    const nextIndex = iframeHistory.index - 1;
    const nextUrl = iframeHistory.entries[nextIndex];
    if (!nextUrl) return;
    setIframeHistory((prev) => ({ ...prev, index: nextIndex }));
    setCurrentUrl(nextUrl);
    setIsLoading(true);
    setErrorMessage(null);
    commitMeta(nextUrl);
  }, [commitMeta, engineMode, iframeHistory, paneId]);

  const handleGoForward = useCallback(() => {
    if (engineMode === "native") {
      void goForwardDesktopBrowserPane(paneId).catch(() => undefined);
      return;
    }
    if (iframeHistory.index < 0 || iframeHistory.index >= iframeHistory.entries.length - 1) return;
    const nextIndex = iframeHistory.index + 1;
    const nextUrl = iframeHistory.entries[nextIndex];
    if (!nextUrl) return;
    setIframeHistory((prev) => ({ ...prev, index: nextIndex }));
    setCurrentUrl(nextUrl);
    setIsLoading(true);
    setErrorMessage(null);
    commitMeta(nextUrl);
  }, [commitMeta, engineMode, iframeHistory, paneId]);

  const handleReload = useCallback(() => {
    if (!currentUrl) return;
    setErrorMessage(null);
    setIsLoading(true);
    if (engineMode === "native") {
      void reloadDesktopBrowserPane(paneId).catch(() => undefined);
      return;
    }
    setReloadKey((value) => value + 1);
  }, [currentUrl, engineMode, paneId]);

  const handleStop = useCallback(() => {
    if (engineMode === "native") {
      void stopDesktopBrowserPane(paneId).catch(() => undefined);
      setIsLoading(false);
    }
  }, [engineMode, paneId]);

  const handleClearData = useCallback(() => {
    if (engineMode !== "native") return;
    void clearDesktopBrowserPaneData(paneId).catch(() => undefined);
  }, [engineMode, paneId]);

  const handleOpenExternal = useCallback(() => {
    if (!currentUrl) return;
    if (isDesktopBridgeAvailable()) {
      void openDesktopExternalURL(currentUrl).catch(() => {
        window.open(currentUrl, "_blank", "noopener,noreferrer");
      });
      return;
    }
    window.open(currentUrl, "_blank", "noopener,noreferrer");
  }, [currentUrl]);

  // 原生子 WebView 位于主窗口上方，检测到任意模态对话框挂载时主动隐藏避免遮挡 React 浮层。
  useEffect(() => {
    if (engineMode !== "native" || typeof document === "undefined") {
      setModalOccluded(false);
      return;
    }
    const syncOcclusion = () => setModalOccluded(hasActiveModalOverlay());
    syncOcclusion();
    const observer = new MutationObserver(syncOcclusion);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [engineMode]);

  // 原生桌面浏览器生命周期：首次具备 URL 后创建隔离窗格，卸载时销毁。
  useEffect(() => {
    if (engineMode !== "native" || !currentUrl) {
      return;
    }
    if (nativeCreatedRef.current) {
      return;
    }
    let cancelled = false;
    const bounds = readViewportBounds(viewportRef.current);
    void createDesktopBrowserPane(paneId, currentUrl, bounds)
      .then(() => {
        if (cancelled) {
          void destroyDesktopBrowserPane(paneId).catch(() => undefined);
          return;
        }
        nativeCreatedRef.current = true;
        const shouldShow = isVisible && !hasActiveModalOverlay() && bounds.width > 0 && bounds.height > 0;
        void setDesktopBrowserPaneVisible(paneId, shouldShow).catch(() => undefined);
      })
      .catch(() => {
        // 旧版桌面宿主尚未注册 browser.* 桥接命令时平滑回退到安全 iframe 模式。
        if (!cancelled) {
          setNativeFallback(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [currentUrl, engineMode, isVisible, paneId]);

  // 组件卸载时彻底销毁对应原生子窗格，释放独立进程与内存。
  useEffect(() => () => {
    if (nativeCreatedRef.current) {
      nativeCreatedRef.current = false;
      void destroyDesktopBrowserPane(paneId).catch(() => undefined);
    }
  }, [paneId]);

  // 订阅原生子窗格回传的 URL / 标题 / 历史 / 加载状态。
  useEffect(() => {
    if (engineMode !== "native") return;
    return subscribeDesktopBrowserPaneState(paneId, (state) => {
      if (state.url) {
        setCurrentUrl(state.url);
        commitMeta(state.url, state.title);
      } else if (state.title && currentUrl) {
        commitMeta(currentUrl, state.title);
      }
      setNativeCanGoBack(state.can_go_back);
      setNativeCanGoForward(state.can_go_forward);
      setIsLoading(state.is_loading);
      setErrorMessage(state.error ?? null);
    });
  }, [commitMeta, currentUrl, engineMode, paneId]);

  // 同步原生子窗格可见态（收起面板、切标签、弹窗遮挡时隐藏）。
  const effectiveNativeVisible = engineMode === "native" && isVisible && !modalOccluded && Boolean(currentUrl);
  useEffect(() => {
    if (engineMode !== "native" || !nativeCreatedRef.current) {
      return;
    }
    void setDesktopBrowserPaneVisible(paneId, effectiveNativeVisible).catch(() => undefined);
  }, [effectiveNativeVisible, engineMode, paneId]);

  // 通过 ResizeObserver + window resize 将占位视口的 CSS 矩形实时同步给原生子窗格。
  useEffect(() => {
    if (engineMode !== "native" || !currentUrl) {
      return;
    }
    const element = viewportRef.current;
    if (!element) {
      return;
    }
    let frameId = 0;
    const syncBounds = () => {
      frameId = 0;
      if (!nativeCreatedRef.current) return;
      const bounds = readViewportBounds(viewportRef.current);
      void setDesktopBrowserPaneBounds(paneId, bounds).catch(() => undefined);
    };
    const scheduleSync = () => {
      if (frameId !== 0) return;
      frameId = window.requestAnimationFrame(syncBounds);
    };
    scheduleSync();
    const resizeObserver = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(scheduleSync)
      : null;
    resizeObserver?.observe(element);
    window.addEventListener("resize", scheduleSync);
    return () => {
      if (frameId !== 0) {
        window.cancelAnimationFrame(frameId);
      }
      resizeObserver?.disconnect();
      window.removeEventListener("resize", scheduleSync);
    };
  }, [currentUrl, effectiveNativeVisible, engineMode, paneId]);

  const canGoBack = engineMode === "native" ? nativeCanGoBack : iframeHistory.index > 0;
  const canGoForward = engineMode === "native"
    ? nativeCanGoForward
    : iframeHistory.index >= 0 && iframeHistory.index < iframeHistory.entries.length - 1;
  const showExternalIframeHint = engineMode === "iframe"
    && Boolean(currentUrl)
    && !isLoopbackUrl(currentUrl)
    && !dismissedEmbedHint;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent">
      <BrowserToolbar
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        currentUrl={currentUrl}
        engineMode={engineMode}
        isLoading={isLoading}
        onClearData={engineMode === "native" ? handleClearData : undefined}
        onGoBack={handleGoBack}
        onGoForward={handleGoForward}
        onOpenExternal={handleOpenExternal}
        onReload={handleReload}
        onStop={engineMode === "native" ? handleStop : undefined}
        onSubmitUrl={navigateToUrl}
      />

      {invalidUrlNotice ? (
        <div
          className="flex shrink-0 items-center justify-between gap-2 border-b divider-subtle bg-(--surface-panel-background) px-3 py-1.5"
          role="alert"
        >
          <span className={cn("flex items-center gap-1.5", getUiTypographyClassName({ role: "metadata", tone: "default" }))}>
            <AlertCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-(--icon-muted)" />
            {t("workbench.browser_invalid_url")}
          </span>
          <UiIconButton
            aria-label={t("common.close")}
            focusInset
            onClick={() => setInvalidUrlNotice(false)}
            size="xs"
            variant="ghost"
          >
            <X aria-hidden="true" className="h-3 w-3" />
          </UiIconButton>
        </div>
      ) : null}

      {showExternalIframeHint ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b divider-subtle bg-(--surface-panel-background) px-3 py-1.5">
          <span className={cn("min-w-0 flex-1 truncate", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
            {t("workbench.browser_iframe_embed_hint")}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <UiButton onClick={handleOpenExternal} size="xs" variant="outline">
              <ExternalLink aria-hidden="true" className="h-3 w-3" />
              {t("workbench.browser_open_external")}
            </UiButton>
            <UiIconButton
              aria-label={t("common.close")}
              focusInset
              onClick={() => setDismissedEmbedHint(true)}
              size="xs"
              variant="ghost"
            >
              <X aria-hidden="true" className="h-3 w-3" />
            </UiIconButton>
          </div>
        </div>
      ) : null}

      {errorMessage ? (
        <div
          className="flex shrink-0 items-center justify-between gap-2 border-b divider-subtle bg-(--surface-panel-background) px-3 py-1.5"
          role="alert"
        >
          <span className={cn("min-w-0 flex-1 truncate", getUiTypographyClassName({ role: "metadata", tone: "default" }))}>
            {errorMessage}
          </span>
          <UiButton onClick={handleOpenExternal} size="xs" variant="outline">
            <ExternalLink aria-hidden="true" className="h-3 w-3" />
            {t("workbench.browser_open_external")}
          </UiButton>
        </div>
      ) : null}

      {!currentUrl ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-8 text-center">
          <div className="flex max-w-sm flex-col items-center gap-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-(--surface-interactive-hover-background) text-(--icon-default)">
              <Globe aria-hidden="true" className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <h3 className={getUiTypographyClassName({ role: "sectionTitle", tone: "strong" })}>
                {t("workbench.browser_empty_title")}
              </h3>
              <p className={getUiTypographyClassName({ role: "supporting", tone: "muted" })}>
                {t(engineMode === "native"
                  ? "workbench.browser_empty_native_description"
                  : "workbench.browser_empty_iframe_description")}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {WORKBENCH_BROWSER_QUICK_TARGETS.map((target) => (
                <UiButton
                  key={target.url}
                  onClick={() => navigateToUrl(target.url)}
                  size="xs"
                  variant="outline"
                >
                  {target.label}
                </UiButton>
              ))}
            </div>
          </div>
        </div>
      ) : engineMode === "native" ? (
        <div
          ref={viewportRef}
          aria-label={t("workbench.browser_viewport_label")}
          className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center bg-transparent"
          data-browser-engine="native"
          data-browser-occluded={modalOccluded ? "true" : "false"}
        >
          {modalOccluded ? (
            <span className={getUiTypographyClassName({ role: "metadata", tone: "muted" })}>
              {t("workbench.browser_paused_for_modal")}
            </span>
          ) : isLoading ? (
            <span className={getUiTypographyClassName({ role: "metadata", tone: "muted" })}>
              {t("common.loading")}
            </span>
          ) : null}
        </div>
      ) : (
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden" data-browser-engine="iframe">
          <iframe
            key={`${reloadKey}:${currentUrl}`}
            className="h-full w-full border-0 bg-(--surface-paper-background)"
            onError={() => {
              setIsLoading(false);
              setErrorMessage(t("workbench.browser_load_failed"));
            }}
            onLoad={() => {
              setIsLoading(false);
            }}
            referrerPolicy="no-referrer"
            sandbox={IFRAME_SANDBOX}
            src={currentUrl}
            title={deriveBrowserTabTitle(currentUrl)}
          />
        </div>
      )}
    </div>
  );
}
