/**
 * INPUT: 当前路由、视口尺寸、移动页头动作与全局聊天完成事件。
 * OUTPUT: 稳定承载侧栏、移动端页头及动作槽、子路由（内容区独立 Suspense）、聊天完成订阅与桌面工作台浏览器 Agent 中继的应用布局。
 * POS: 路由布局根，独占页头动作挂载点生命周期并通过中立 Context 提供；通知订阅固定在此，窄屏详情页不渲染侧栏时仍接收 Room 未读；
 *      浏览器中继同样常驻，Agent 在用户未打开工作台时也能驱动内置浏览器。
 */

import { Suspense, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";

import { DesktopAssistHost } from "@/features/conversation/room/dm/desktop-assist-host";
import { useWorkbenchBrowserRelay } from "@/features/conversation/shared/browser/use-workbench-browser-relay";
import { useChatCompletionNotifications } from "@/features/home/notifications/use-chat-completion-notifications";
import { SidebarWidePanel } from "@/features/navigation/sidebar/sidebar-wide-panel";
import { useMediaQuery } from "@/shared/lib/react/dom-hooks";
import {
  APP_NARROW_VIEWPORT_MEDIA_QUERY,
  HOME_PAGE_PADDING_CLASS,
} from "@/shared/ui/layout/layout-constants";
import { cn } from "@/shared/ui/class-name";
import { useI18n } from "@/shared/i18n/i18n-context";
import { PageHeaderActionsContext } from "@/shared/lib/react/page-header-actions-context";

import { PageFallback } from "../router/router-helpers";

import { MobileAppPageHeader } from "./mobile-app-page-header";
import { resolveMobileAppRoute } from "./mobile-app-route-model";

export function AppLayout() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { t } = useI18n();
  const isNarrowViewport = useMediaQuery(APP_NARROW_VIEWPORT_MEDIA_QUERY);
  const mobileRoute = resolveMobileAppRoute({ pathname, search });
  const isMobileAppLayout = isNarrowViewport;
  const isMobileDirectory = (
    isMobileAppLayout
    && mobileRoute.mode === "directory"
  );
  const isMobileContent = (
    isMobileAppLayout
    && mobileRoute.mode !== "directory"
  );
  const [mobileHeaderActionsTarget, setMobileHeaderActionsTarget] =
    useState<HTMLElement | null>(null);
  useChatCompletionNotifications();
  useWorkbenchBrowserRelay();

  return (
    <main className="desktop-window-frame relative flex h-dvh w-full overflow-hidden bg-transparent text-foreground">
      <DesktopAssistHost />
      {!isMobileAppLayout || isMobileDirectory ? (
        <SidebarWidePanel
          fillAvailableWidth={isMobileDirectory}
          navigationOnly={isMobileDirectory}
        />
      ) : null}
      {!isMobileDirectory ? (
        <div className={cn(
          "desktop-app-stage relative flex min-h-0 flex-1 flex-col overflow-hidden",
          !isMobileContent && HOME_PAGE_PADDING_CLASS,
        )}>
          <PageHeaderActionsContext.Provider value={mobileHeaderActionsTarget}>
            {isMobileAppLayout && mobileRoute.mode === "detail" ? (
              <MobileAppPageHeader
                actionsRef={setMobileHeaderActionsTarget}
                onBack={() => navigate(mobileRoute.backPath)}
                title={t(mobileRoute.titleKey)}
              />
            ) : null}
            {/* 子路由首次懒加载只替换内容区，常驻侧栏不被外层 Suspense 隐藏。 */}
            <Suspense fallback={<PageFallback />}>
              <Outlet />
            </Suspense>
          </PageHeaderActionsContext.Provider>
        </div>
      ) : null}
    </main>
  );
}
