// INPUT: 浏览器标签 ID、初始 URL、面板可见态、是否保活原生窗格（Agent 标签）与标签元数据回调。
// OUTPUT: 双引擎内置浏览器视图（桌面原生隔离 WKWebView/WebView2 优先，Web 或旧版宿主自动回落安全 iframe）。
// POS: 右侧工作台 Browser 业务面；仅在 Browser 标签打开时懒加载，原生子视图自动跟随视口矩形与弹窗遮挡。
//      Agent 标签的原生窗格可能先由中继创建：视图挂载时接管已有窗格，卸载时只隐藏，由关闭标签回收。

"use client";

import { AlertCircle, ExternalLink, Globe, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { isDesktopRuntime } from "@/config/desktop-runtime";
import {
  canUseDesktopBrowserPane,
  createDesktopBrowserPane,
  destroyDesktopBrowserPane,
  getDesktopBrowserPaneState,
  goBackDesktopBrowserPane,
  goForwardDesktopBrowserPane,
  isDesktopBridgeAvailable,
  isDesktopBrowserPaneCreated,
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
import { useSurfaceVisible } from "@/shared/ui/layout/surface-visibility";
import { NATIVE_SURFACE_DATA_ATTRIBUTES } from "@/shared/ui/overlay/overlay-contract";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import { BrowserToolbar } from "./browser-toolbar";
import {
  deriveBrowserTabTitle,
  isLoopbackUrl,
  normalizeBrowserUrl,
  resolveIframeSandbox,
  WORKBENCH_BROWSER_QUICK_TARGETS,
} from "./browser-url-model";

const OVERLAY_OCCLUSION_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-modal-root="true"]',
  '[data-onboarding-tour-card]',
  '[data-onboarding-tour-backdrop="true"]',
].join(", ");

interface WorkbenchBrowserViewProps {
  initialUrl: string;
  isVisible: boolean;
  // 为真时卸载只隐藏原生窗格：Agent 在用户切走后仍需继续驱动同一页面。
  keepNativeAlive?: boolean;
  onTabMetaChange?: (patch: { title?: string; url?: string }) => void;
  paneId: string;
}

function hasOverlayIntersecting(viewport: HTMLElement | null): boolean {
  if (typeof document === "undefined" || !viewport) {
    return false;
  }
  // 拖拽工作台分隔线时临时隐藏原生子窗格，避免 WebView2/WKWebView 吞掉鼠标移动事件。
  if (document.documentElement.hasAttribute("data-resize-cursor")) {
    return true;
  }
  const paneRect = viewport.getBoundingClientRect();
  for (const element of document.querySelectorAll<HTMLElement>(OVERLAY_OCCLUSION_SELECTOR)) {
    if (viewport.contains(element)) continue;
    // 模态对话框与居中导览遮罩铺满视口，一律视为遮挡；菜单、下拉列表与锚定导览卡按自身矩形判定。
    if (
      element.getAttribute("aria-modal") === "true"
      || element.getAttribute("role") === "alertdialog"
      || element.getAttribute("data-onboarding-tour-backdrop") === "true"
    ) {
      return true;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    if (rect.left < paneRect.right && rect.right > paneRect.left
      && rect.top < paneRect.bottom && rect.bottom > paneRect.top) {
      return true;
    }
  }
  return false;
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
  keepNativeAlive = false,
  onTabMetaChange,
  paneId,
}: WorkbenchBrowserViewProps) {
  const { t } = useI18n();
  const surfaceVisible = useSurfaceVisible();
  const effectiveIframeVisible = isVisible && surfaceVisible;
  const normalizedInitialUrl = useMemo(() => normalizeBrowserUrl(initialUrl) ?? "", [initialUrl]);

  const [nativeFallback, setNativeFallback] = useState(false);
  const useNativeEngine = !nativeFallback && isDesktopRuntime() && canUseDesktopBrowserPane();
  const engineMode: "iframe" | "native" = useNativeEngine ? "native" : "iframe";

  const cachedNativeState = useNativeEngine ? getDesktopBrowserPaneState(paneId) : null;
  const [iframeHistory, setIframeHistory] = useState<{ entries: string[]; index: number }>(() => ({
    entries: normalizedInitialUrl ? [normalizedInitialUrl] : [],
    index: normalizedInitialUrl ? 0 : -1,
  }));
  const [reloadKey, setReloadKey] = useState(0);
  const [currentUrl, setCurrentUrl] = useState(() => cachedNativeState?.url || normalizedInitialUrl);
  const [isLoading, setIsLoading] = useState(() => (
    cachedNativeState ? cachedNativeState.is_loading : Boolean(normalizedInitialUrl)
  ));
  const [nativeCanGoBack, setNativeCanGoBack] = useState(() => cachedNativeState?.can_go_back ?? false);
  const [nativeCanGoForward, setNativeCanGoForward] = useState(() => cachedNativeState?.can_go_forward ?? false);
  const [errorMessage, setErrorMessage] = useState<string | null>(() => cachedNativeState?.error ?? null);
  const [invalidUrlNotice, setInvalidUrlNotice] = useState(false);
  const [dismissedEmbedHint, setDismissedEmbedHint] = useState(false);
  const [modalOccluded, setModalOccluded] = useState(false);
  // 首次可见后才创建原生 WKWebView/WebView2 或加载 iframe：避免后台持久化标签在进入房间时预占多个渲染进程。
  const [hasBeenVisible, setHasBeenVisible] = useState(isVisible);
  if (isVisible && !hasBeenVisible) {
    setHasBeenVisible(true);
  }

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const nativeCreatedRef = useRef(isDesktopBrowserPaneCreated(paneId));
  const currentUrlRef = useRef(currentUrl);
  currentUrlRef.current = currentUrl;
  const onTabMetaChangeRef = useRef(onTabMetaChange);
  onTabMetaChangeRef.current = onTabMetaChange;

  const commitMeta = useCallback((url: string, title?: string | null) => {
    onTabMetaChangeRef.current?.({
      title: deriveBrowserTabTitle(url, title),
      url,
    });
  }, []);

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

  // 原生子 WebView 绘制在整个 Web 内容之上，任何与窗格相交的 React 浮层（对话框、菜单、下拉列表）都会被它盖住；
  // 浮层挂载或移除时重新判定相交，仅在确有遮挡时隐藏窗格。Tooltip 不参与判定，避免悬停工具栏时窗格闪烁；它读取视口的原生占位标记自行翻到另一侧。
  // 仅当前可见且已加载 URL 的标签页挂载观察器，避免隐藏标签页在 document.body 上累积全局 MutationObserver。
  useEffect(() => {
    if (engineMode !== "native" || !isVisible || !currentUrl || typeof document === "undefined") {
      setModalOccluded(false);
      return;
    }
    let frameId = 0;
    const syncOcclusion = () => {
      frameId = 0;
      setModalOccluded(hasOverlayIntersecting(viewportRef.current));
    };
    const scheduleSync = () => {
      if (frameId === 0) {
        frameId = window.requestAnimationFrame(syncOcclusion);
      }
    };
    syncOcclusion();
    const observer = new MutationObserver(scheduleSync);
    observer.observe(document.body, { attributes: true, attributeFilter: ["data-state", "hidden", "style"], childList: true, subtree: true });
    const resizeObserverAttr = new MutationObserver(scheduleSync);
    resizeObserverAttr.observe(document.documentElement, { attributes: true, attributeFilter: ["data-resize-cursor"] });
    return () => {
      observer.disconnect();
      resizeObserverAttr.disconnect();
      if (frameId !== 0) window.cancelAnimationFrame(frameId);
    };
  }, [currentUrl, engineMode, isVisible]);

  const latestVisibilityRef = useRef(false);
  latestVisibilityRef.current = engineMode === "native" && isVisible && !modalOccluded && Boolean(currentUrl);
  const nativeCreatingRef = useRef(false);
  const unmountedRef = useRef(false);

  // 原生桌面浏览器生命周期：首次可见且具备 URL 后只创建一次隔离窗格。
  // 依赖变化不得触发销毁：窗格回传的规范化 URL 会立即改写 currentUrl，若在 cleanup 中销毁会把刚复用的窗格删掉。
  useEffect(() => {
    if (
      engineMode !== "native"
      || !hasBeenVisible
      || !currentUrl
      || nativeCreatedRef.current
      || nativeCreatingRef.current
    ) {
      return;
    }
    nativeCreatingRef.current = true;
    void createDesktopBrowserPane(paneId, currentUrl, readViewportBounds(viewportRef.current))
      .then(() => {
        nativeCreatingRef.current = false;
        if (unmountedRef.current) {
          if (!keepNativeAliveRef.current) {
            void destroyDesktopBrowserPane(paneId).catch(() => undefined);
          }
          return;
        }
        nativeCreatedRef.current = true;
        const bounds = readViewportBounds(viewportRef.current);
        if (bounds.width > 0 && bounds.height > 0) {
          void setDesktopBrowserPaneBounds(paneId, bounds).catch(() => undefined);
        }
        void setDesktopBrowserPaneVisible(paneId, latestVisibilityRef.current).catch(() => undefined);
      })
      .catch(() => {
        nativeCreatingRef.current = false;
        // 旧版桌面宿主尚未注册 browser.* 桥接命令时平滑回退到安全 iframe 模式。
        if (!unmountedRef.current) {
          setNativeFallback(true);
        }
      });
  }, [currentUrl, engineMode, hasBeenVisible, paneId]);

  // 组件卸载时彻底销毁对应原生子窗格，释放独立进程与内存；创建仍在途时由其完成回调负责销毁。
  // Agent 标签只隐藏：窗格归标签所有，关闭标签时由工作台面板回收。
  const keepNativeAliveRef = useRef(keepNativeAlive);
  keepNativeAliveRef.current = keepNativeAlive;
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (!nativeCreatedRef.current) return;
      if (keepNativeAliveRef.current) {
        void setDesktopBrowserPaneVisible(paneId, false).catch(() => undefined);
        return;
      }
      nativeCreatedRef.current = false;
      void destroyDesktopBrowserPane(paneId).catch(() => undefined);
    };
  }, [paneId]);

  // 订阅原生子窗格回传的 URL / 标题 / 历史 / 加载状态；若窗格先于视图创建，先回放最近一次缓存状态。
  useEffect(() => {
    if (engineMode !== "native") return;
    const applyState = (state: NonNullable<ReturnType<typeof getDesktopBrowserPaneState>>) => {
      if (state.url) {
        setCurrentUrl(state.url);
        commitMeta(state.url, state.title);
      } else if (state.title && currentUrlRef.current) {
        commitMeta(currentUrlRef.current, state.title);
      }
      setNativeCanGoBack(state.can_go_back);
      setNativeCanGoForward(state.can_go_forward);
      setIsLoading(state.is_loading);
      if (state.error) {
        setErrorMessage(state.error);
      } else if (state.is_loading) {
        setErrorMessage(null);
      }
    };
    const cached = getDesktopBrowserPaneState(paneId);
    if (cached) {
      applyState(cached);
    }
    return subscribeDesktopBrowserPaneState(paneId, applyState);
  }, [commitMeta, engineMode, paneId]);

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
    if (engineMode !== "native" || !currentUrl || !effectiveNativeVisible) {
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
      if (bounds.width <= 0 || bounds.height <= 0) return;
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
        autoFocusAddress={isVisible && !currentUrl}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        currentUrl={currentUrl}
        isLoading={isLoading}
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
          <div className="flex shrink-0 items-center gap-1">
            <UiButton onClick={handleOpenExternal} size="xs" variant="outline">
              <ExternalLink aria-hidden="true" className="h-3 w-3" />
              {t("workbench.browser_open_external")}
            </UiButton>
            <UiIconButton
              aria-label={t("common.close")}
              focusInset
              onClick={() => setErrorMessage(null)}
              size="xs"
              variant="ghost"
            >
              <X aria-hidden="true" className="h-3 w-3" />
            </UiIconButton>
          </div>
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
          {...(modalOccluded ? {} : NATIVE_SURFACE_DATA_ATTRIBUTES)}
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
      ) : effectiveIframeVisible ? (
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
            sandbox={resolveIframeSandbox(currentUrl, typeof window === "undefined" ? null : window.location.origin)}
            src={currentUrl}
            title={deriveBrowserTabTitle(currentUrl)}
          />
        </div>
      ) : (
        <div
          className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
          data-browser-engine="iframe"
          data-browser-iframe-suspended="true"
        />
      )}
    </div>
  );
}
