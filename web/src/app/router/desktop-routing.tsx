// INPUT: 桌面入口内容、嵌套路由出口与桌面独立窗口路由配置。
// OUTPUT: 桌面窗口客户区布局、加载占位，以及 OAuth 回调与独立设置窗口路由器。
// POS: Desktop App 路由壳与独立入口路由器；不拥有宿主标题栏、页面业务或加载图标 recipe。

import { lazy, Suspense, type ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";

import { AuthGuard } from "@/app/router/auth-guard";
import { OnboardingTourProvider } from "@/features/onboarding/tour/tour-provider";
import { useI18n } from "@/shared/i18n/i18n-context";
import { APP_ROUTE_PATHS } from "@/shared/navigation/route-paths";
import { cn } from "@/shared/ui/class-name";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import { HOME_PAGE_PADDING_CLASS } from "@/shared/ui/layout/layout-constants";

const ConnectorOAuthCallbackPage = lazy(() =>
  import("@/pages/connectors/connector-oauth-callback-page").then((m) => ({
    default: m.ConnectorOAuthCallbackPage,
  })),
);

const LoginPage = lazy(() =>
  import("@/pages/login/login-page").then((m) => ({ default: m.LoginPage })),
);

const SettingsPage = lazy(() =>
  import("@/pages/settings/settings-page").then((m) => ({ default: m.SettingsPage })),
);

export function DesktopEntryLayout({
  children,
}: {
  children?: ReactNode;
}) {
  return (
    <main className="desktop-window-frame relative flex h-screen w-full overflow-hidden bg-transparent text-foreground">
      <div
        className={cn(
          "desktop-entry-stage relative flex min-h-0 flex-1 flex-col overflow-hidden",
          HOME_PAGE_PADDING_CLASS,
        )}
      >
        {children ?? <Outlet />}
      </div>
    </main>
  );
}

export function DesktopEntryFallback() {
  const { t } = useI18n();

  return (
    <DesktopEntryLayout>
      <div
        data-bootstrap-pending="true"
        aria-busy="true"
        aria-label={t("common.loading")}
        className="flex h-full items-center justify-center"
        role="status"
      >
        <LoaderCircle
          aria-hidden
          className={getUiSpinnerClassName({ size: "xl", tone: "primary" })}
        />
      </div>
    </DesktopEntryLayout>
  );
}

// 回调页不需要在线会话：POST /connectors/oauth/callback 已对桌面 token bypass，
// 后端 CompleteOAuthCallback 从 OAuth state 自解析 owner。系统浏览器没有 Nexus 登录态，
// 套 AuthGuard 会让 auth/status 401 把回调页挡住，token 交换永远跑不到。
export function DesktopOAuthCallbackRouter() {
  return (
    <BrowserRouter>
      <Suspense fallback={<DesktopEntryFallback />}>
        <Routes>
          <Route
            element={<ConnectorOAuthCallbackPage />}
            path={APP_ROUTE_PATHS.connectorsOauthCallback}
          />
          <Route element={<Navigate replace to={APP_ROUTE_PATHS.connectorsOauthCallback} />} path="*" />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export function DesktopSettingsRouter() {
  return (
    <BrowserRouter>
      <OnboardingTourProvider>
        <Suspense fallback={<DesktopEntryFallback />}>
          <Routes>
            <Route element={<LoginPage />} path={APP_ROUTE_PATHS.login} />
            <Route element={<AuthGuard />}>
              <Route element={<DesktopEntryLayout />}>
                <Route element={<SettingsPage standalone />} path={APP_ROUTE_PATHS.settings} />
              </Route>
            </Route>
            <Route element={<Navigate replace to={APP_ROUTE_PATHS.settings} />} path="*" />
          </Routes>
        </Suspense>
      </OnboardingTourProvider>
    </BrowserRouter>
  );
}
