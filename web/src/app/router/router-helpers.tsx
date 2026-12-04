// INPUT: 当前界面语言与受保护会话根出口。
// OUTPUT: 路由懒加载共享 Spinner 占位（含阻止提前报告启动就绪标记），以及已认证会话根壳层。
// POS: 顶层路由与 AppLayout 共用的路由辅助组件；不拥有加载图标 recipe 或页面业务。

import { lazy, Suspense } from "react";
import { LoaderCircle } from "lucide-react";
import { Outlet } from "react-router-dom";

import { useI18n } from "@/shared/i18n/i18n-context";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";

const ChannelAuthorizationPresenter = lazy(() =>
  import("@/features/capability/channels/authorization/channel-authorization-presenter").then((m) => ({
    default: m.ChannelAuthorizationPresenter,
  })),
);

/** 页面加载占位 */
export function PageFallback() {
  const { t } = useI18n();

  return (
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
  );
}

export function AuthenticatedAppSessionRoot() {
  return (
    <>
      <Outlet />
      <Suspense fallback={null}>
        <ChannelAuthorizationPresenter />
      </Suspense>
    </>
  );
}
