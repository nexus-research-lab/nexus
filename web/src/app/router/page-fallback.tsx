// INPUT: 当前界面语言。
// OUTPUT: 路由懒加载期间的共享 Spinner 占位，并携带阻止提前报告启动就绪的标记。
// POS: 顶层路由与 AppLayout 内容区共用的 Suspense fallback；不拥有加载图标 recipe。

import { LoaderCircle } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";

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
