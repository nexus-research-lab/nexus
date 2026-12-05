// INPUT: 认证启动状态、一次性 Setup capability、owner 草稿与初始化命令结果。
// OUTPUT: 共享访问入口布局内的首次 Deployment owner 初始化表单、公共 Panel 与失败提示及成功后的工作台导航。
// POS: Setup 页面业务入口；不持久化 capability，也不在结果未知时自动重放创建请求。
"use client";

import { ArrowRight, CheckCircle2, KeyRound, ServerCog } from "lucide-react";
import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";

import { AccessPageFrame, AccessPageIntroduction } from "@/features/access/access-page-frame";
import { UiPanel } from "@/shared/ui/panel";
import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { APP_ROUTE_PATHS } from "@/shared/navigation/route-paths";
import { setupControlOwnerApi } from "@/lib/api/account/control-api";
import { useAuth } from "@/shared/auth/auth-context";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiButton } from "@/shared/ui/button/button";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { UiField, UiInput } from "@/shared/ui/form/form-control";
import { AppLoadingState } from "@/shared/ui/layout/app-loading-screen";

interface SetupDraft {
  setupToken: string;
  deploymentName: string;
  username: string;
  displayName: string;
  password: string;
  confirmPassword: string;
}

const INITIAL_DRAFT: SetupDraft = {
  setupToken: "",
  deploymentName: "Nexus",
  username: "admin",
  displayName: "Admin",
  password: "",
  confirmPassword: "",
};

export function SetupPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const fieldId = useId();
  const submittingRef = useRef(false);
  const { isBootstrapped, refreshStatus, status } = useAuth();
  const [draft, setDraft] = useState(INITIAL_DRAFT);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [failure, setFailure] = useState(false);
  const validationKey = useMemo(() => validateSetupDraft(draft), [draft]);

  if (!isBootstrapped) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-(--secondary)">
        <AppLoadingState message={t("setup.loading")} />
      </main>
    );
  }
  if (status && !status.setup_required) {
    return (
      <Navigate
        replace
        to={status.authenticated ? APP_ROUTE_PATHS.home : APP_ROUTE_PATHS.login}
      />
    );
  }

  if (status?.setup_enabled === false) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-(--secondary) px-6 py-10 text-foreground">
        <UiPanel className="w-full max-w-[480px] text-center" padding="lg" radius="lg" variant="filled">
          <ServerCog className="mx-auto h-10 w-10 text-(--brand)" />
          <h1 className={cn("mt-5", getUiTypographyClassName({ role: "objectTitle", tone: "strong" }))}>
            {t("setup.disabled_title")}
          </h1>
          <p className={cn("mt-3", getUiTypographyClassName({ role: "supporting", tone: "muted" }))}>
            {t("setup.disabled_description")}
          </p>
        </UiPanel>
      </main>
    );
  }

  const setField = (field: keyof SetupDraft, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setFailure(false);
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (validationKey || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setIsSubmitting(true);
    setFailure(false);
    try {
      await setupControlOwnerApi({
        setupToken: draft.setupToken,
        deploymentName: draft.deploymentName,
        username: draft.username,
        displayName: draft.displayName,
        password: draft.password,
      });
      await refreshStatus();
      navigate(APP_ROUTE_PATHS.home, { replace: true });
    } catch {
      setFailure(true);
      await refreshStatus()
        .then((nextStatus) => {
          if (!nextStatus.setup_required) {
            navigate(
              nextStatus.authenticated ? APP_ROUTE_PATHS.home : APP_ROUTE_PATHS.login,
              { replace: true },
            );
          }
        })
        .catch(() => undefined);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <AccessPageFrame formWidth="wide" introduction={
      <AccessPageIntroduction
        backHomeLabel={t("login.intro_back_home")}
        eyebrow={t("setup.eyebrow")}
        title={t("setup.headline")}
        description={t("setup.description")}
      >
        <div className={cn("mt-10 grid max-w-[560px] gap-3 border-t border-(--material-input-border) pt-5 sm:grid-cols-2", getUiTypographyClassName({ role: "supporting", tone: "muted" }))}>
          <p className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{t("setup.fact_identity")}</p>
          <p className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{t("setup.fact_data")}</p>
        </div>
      </AccessPageIntroduction>
    }>
      <UiPanel aria-labelledby={`${fieldId}-title`} className="w-full" padding="lg" radius="lg" variant="filled">
        <div className="flex items-start justify-between gap-5">
          <div>
            <div className={cn("inline-flex items-center gap-2", getUiTypographyClassName({ role: "caption", tone: "muted", weight: "semibold" }))}>
              <ServerCog className="h-4 w-4 text-(--brand)" />
              {t("setup.form_eyebrow")}
            </div>
            <h2 id={`${fieldId}-title`} className={cn("mt-3", getUiTypographyClassName({ role: "objectTitle", tone: "strong" }))}>{t("setup.form_title")}</h2>
          </div>
          <KeyRound className="h-6 w-6 text-(--icon-muted)" />
        </div>

        <form aria-busy={isSubmitting} className="mt-6" onSubmit={submit}>
          <fieldset className="m-0 min-w-0 space-y-4 border-0 p-0" disabled={isSubmitting}>
            <UiField htmlFor={`${fieldId}-capability`} label={t("setup.capability")} required>
              <UiInput
                autoComplete="off"
                id={`${fieldId}-capability`}
                minLength={32}
                onChange={(event) => setField("setupToken", event.target.value)}
                required
                type="password"
                value={draft.setupToken}
                variant="surface"
              />
            </UiField>
            <div className="grid gap-4 sm:grid-cols-2">
              <UiField htmlFor={`${fieldId}-deployment`} label={t("setup.deployment_name")} required>
                <UiInput id={`${fieldId}-deployment`} maxLength={128} onChange={(event) => setField("deploymentName", event.target.value)} required value={draft.deploymentName} variant="surface" />
              </UiField>
              <UiField htmlFor={`${fieldId}-username`} label={t("login.username")} required>
                <UiInput autoComplete="username" id={`${fieldId}-username`} maxLength={64} minLength={3} onChange={(event) => setField("username", event.target.value)} pattern="[a-z0-9._-]+" required value={draft.username} variant="surface" />
              </UiField>
            </div>
            <UiField htmlFor={`${fieldId}-display-name`} label={t("capability.pairing_display_name")} required>
              <UiInput id={`${fieldId}-display-name`} maxLength={128} onChange={(event) => setField("displayName", event.target.value)} required value={draft.displayName} variant="surface" />
            </UiField>
            <div className="grid gap-4 sm:grid-cols-2">
              <UiField htmlFor={`${fieldId}-password`} label={t("setup.password")} required>
                <UiInput autoComplete="new-password" id={`${fieldId}-password`} minLength={8} onChange={(event) => setField("password", event.target.value)} required type="password" value={draft.password} variant="surface" />
              </UiField>
              <UiField htmlFor={`${fieldId}-confirm-password`} label={t("setup.confirm_password")} required>
                <UiInput autoComplete="new-password" id={`${fieldId}-confirm-password`} minLength={8} onChange={(event) => setField("confirmPassword", event.target.value)} required type="password" value={draft.confirmPassword} variant="surface" />
              </UiField>
            </div>

            {/* 校验文案只随输入出现/消失，属于用户输入后的位移，不计入 CLS；不常驻占位，保持字段与按钮之间的统一间距。 */}
            {validationKey ? <p className={getUiTypographyClassName({ role: "caption", tone: "danger" })}>{t(validationKey)}</p> : null}

            <UiButton aria-busy={isSubmitting || undefined} className="w-full" disabled={Boolean(validationKey) || isSubmitting} size="lg" tone="primary" type="submit" variant="solid">
              <span className="inline-grid items-center justify-items-center">
                <span
                  aria-hidden={isSubmitting || undefined}
                  className={cn("col-start-1 row-start-1", isSubmitting && "invisible")}
                >
                  {t("setup.submit")}
                </span>
                <span
                  aria-hidden={!isSubmitting || undefined}
                  className={cn("col-start-1 row-start-1", !isSubmitting && "invisible")}
                >
                  {t("setup.submitting")}
                </span>
              </span>
              <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" />
            </UiButton>

            {failure ? (
              <UiInlineNotice
                aria-live="assertive"
                message={t("setup.failed_description")}
                role="alert"
                title={t("setup.failed_title")}
                tone="danger"
              />
            ) : null}
          </fieldset>
        </form>
      </UiPanel>
    </AccessPageFrame>
  );
}

function validateSetupDraft(draft: SetupDraft): "setup.validation_capability" | "setup.validation_password" | "setup.validation_confirm" | null {
  if (draft.setupToken.length < 32) {
    return "setup.validation_capability";
  }
  if (draft.password.length < 8) {
    return "setup.validation_password";
  }
  if (draft.password !== draft.confirmPassword) {
    return "setup.validation_confirm";
  }
  return null;
}
