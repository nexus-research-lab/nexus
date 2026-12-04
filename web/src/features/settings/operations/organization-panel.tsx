// INPUT: 当前 Organization 身份、成员目录、管理角色与 Control 邀请 API。
// OUTPUT: 宽窄屏均保留组织身份的治理页、邀请弹窗、紧凑成员目录与邀请记录。
// POS: Operations 组织治理页；组织成员身份是页面的信息架构根。
"use client";

import { SETTINGS_CONTENT_BODY_CLASS_NAME } from "@/features/settings/shared/settings-panel-ui";
import { Copy } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { usePendingCommand } from "@/shared/lib/react/use-pending-command";
import { getOrganizationRoleLabelKey } from "@/features/settings/personal/personal-settings-model";

import {
  SETTINGS_ITEM_TITLE_CLASS_NAME,
} from "@/features/settings/shared/settings-panel-ui";
import {
  createControlOrganizationInvitationApi,
  deleteControlOrganizationInvitationApi,
  listControlOrganizationInvitationsApi,
  revokeControlOrganizationInvitationApi,
  type ControlOrganizationInvitation,
} from "@/lib/api/account/control-api";
import { isRemoteAccountAuthenticated, useAuth } from "@/shared/auth/auth-context";
import { Link } from "react-router-dom";
import { OrganizationActions } from "./organization-actions";
import { WORKSPACE_CONTENT_PAGE_CLASS_NAME } from "@/shared/ui/layout/workspace-content-layout";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiButton } from "@/shared/ui/button/button";
import { UiBadge } from "@/shared/ui/display/badge";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import {
  UiDialogBackdrop,
  UiDialogBody,
  UiDialogFooter,
  UiDialogHeader,
  UiDialogPortal,
  UiDialogShell,
} from "@/shared/ui/dialog/dialog";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { UiField, UiInput } from "@/shared/ui/form/form-control";
import { WorkspaceContentHeader } from "@/shared/ui/layout/workspace-content-header";
import { UiSelectMenu } from "@/shared/ui/menu/select-menu";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { OrganizationMembersPanel } from "./control-members-panel";
import { writeTextToClipboard } from "@/shared/lib/browser/clipboard";

export function OrganizationPanel() {
  const { locale, t } = useI18n();
  const { status } = useAuth();
  const titleId = useId();
  const [invitations, setInvitations] = useState<ControlOrganizationInvitation[]>([]);
  const [role, setRole] = useState<"admin" | "member">("member");
  const [link, setLink] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [actionFailed, setActionFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const { pendingAction, runCommand } = usePendingCommand<"create" | "mutate">();
  const pending = pendingAction !== null;

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      setInvitations(await listControlOrganizationInvitationsApi());
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const openInviteDialog = () => {
    setRole("member");
    setLink("");
    setActionFailed(false);
    setCopied(false);
    setDialogOpen(true);
  };
  const closeInviteDialog = () => {
    if (!pending) setDialogOpen(false);
  };
  const create = () => runCommand("create", async () => {
    setActionFailed(false);
    try {
      const invitation = await createControlOrganizationInvitationApi(role);
      setInvitations((current) => [invitation, ...current]);
      setLink(invitation.join_url);
    } catch {
      setActionFailed(true);
    }
  });
  const mutateInvitation = (invitationID: string, active: boolean) => runCommand("mutate", async () => {
    setActionFailed(false);
    try {
      const mutate = active ? revokeControlOrganizationInvitationApi : deleteControlOrganizationInvitationApi;
      await mutate(invitationID);
      await load();
    } catch {
      setActionFailed(true);
    }
  });
  const copyLink = async () => {
    if (await writeTextToClipboard(link)) setCopied(true);
    else setActionFailed(true);
  };

  const roleLabel = (value: string | null | undefined) => t(
    getOrganizationRoleLabelKey(value ?? "") ?? "settings.personal.role_member",
  );

  const authenticated = isRemoteAccountAuthenticated(status);
  const canManage = status?.organization_role === "owner" || status?.organization_role === "admin";
  return (
    <div className={`${WORKSPACE_CONTENT_PAGE_CLASS_NAME} grid min-w-0 gap-6 pb-8`} data-organization-page>
      <WorkspaceContentHeader
        className="mb-0"
        title={authenticated && status?.organization_id
          ? status.organization_name || t("organization.name_unavailable")
          : t("operations.tabs.organization")}

      />

      <div className={`${SETTINGS_CONTENT_BODY_CLASS_NAME} grid gap-3`}>
        {!authenticated ? <>
          <UiInlineNotice message={t("organization.login_required")} tone="neutral" />
          <Link to="/settings?section=personal">{t("settings.tabs.personal")}</Link>
        </> : !status?.organization_id ? <>
          <p className={getUiTypographyClassName({ role: "body", tone: "muted" })}>{t("organization.no_organization")}</p>
          <OrganizationActions />
        </> : <OrganizationMembersPanel key={status.organization_id} toolbarActions={(
          <div className="flex flex-wrap items-center gap-1">
            <OrganizationActions key={status.organization_id + status.organization_role} />
            {canManage ? <>
            <UiButton aria-haspopup="dialog" aria-expanded={dialogOpen} onClick={openInviteDialog} size="sm" variant="outline">
              {t("organization.invite_action")}
            </UiButton>
            <UiButton aria-haspopup="dialog" aria-expanded={historyOpen} onClick={() => { setHistoryOpen(true); setActionFailed(false); void load(); }} size="sm" variant="outline">
              {t("organization.invitations_title")}
            </UiButton>
            </> : null}
          </div>
        )} />}
      </div>

      {historyOpen ? (
        <UiDialogPortal>
          <UiDialogBackdrop labelledBy={`${titleId}-history`} onClose={() => { if (!pending) setHistoryOpen(false); }}>
            <UiDialogShell size="lg" viewport="adaptiveMax">
              <UiDialogHeader appearance="plain" onClose={() => { if (!pending) setHistoryOpen(false); }} title={t("organization.invitations_title")} titleId={`${titleId}-history`} />
              <UiDialogBody className="px-5 pb-5" scrollable>
                {!loading && !loadFailed ? <p className={getUiTypographyClassName({ role: "caption", tone: "muted" })}>{t("organization.invitations_summary", { total: invitations.length, pending: invitations.filter(isInvitationActive).length })}</p> : null}
                <div className="divide-y divide-(--divider-subtle-color)">
                  {loading && invitations.length === 0 ? (
                    <UiResourceState size="sm" state="loading" title={t("organization.invitations_loading")} variant="plain" />
                  ) : null}
                  {!loading && loadFailed ? (
                    <UiResourceState
                      impact={t("organization.invitations_load_failed")}
                      primaryAction={{ label: t("members.refresh"), onClick: () => void load() }}
                      size="sm"
                      state="error"
                      title={t("organization.invitations_load_failed_title")}
                      variant="plain"
                    />
                  ) : null}
                  {!loading && !loadFailed && invitations.length === 0 ? (
                    <UiResourceState description={t("organization.invitations_empty_description")} size="sm" state="empty" title={t("organization.invitations_empty")} variant="plain" />
                  ) : null}
                  {invitations.map((invitation) => {
                    const active = isInvitationActive(invitation);
                    return (
                      <article className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-(--surface-interactive-hover-background)" key={invitation.invitation_id}>
                        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={SETTINGS_ITEM_TITLE_CLASS_NAME}>{roleLabel(invitation.role)}</span>
                            <UiBadge size="xs" tone={active ? "default" : "warning"}>
                              {t(active ? "members.invite_pending" : invitation.accepted_at ? "members.invite_accepted" : "members.invite_inactive")}
                            </UiBadge>
                          </div>
                          <p className={getUiTypographyClassName({ role: "caption", tone: "muted" })}>
                            {t("organization.invite_created_at", { date: new Date(invitation.created_at).toLocaleDateString(locale) })}
                          </p>
                        </div>
                        {status?.organization_role === "owner" || (status?.organization_role === "admin" && invitation.role === "member") ? (
                          <UiButton
                            disabled={pending || loading}
                            onClick={() => void mutateInvitation(invitation.invitation_id, active)}
                            size="sm"
                            variant="text"
                          >
                            {t(active ? "members.invite_revoke" : "members.invite_delete")}
                          </UiButton>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
                {actionFailed ? <UiInlineNotice className="mt-3" message={t("members.invite_failed")} tone="danger" /> : null}
              </UiDialogBody>
            </UiDialogShell>
          </UiDialogBackdrop>
        </UiDialogPortal>
      ) : null}

      {dialogOpen ? (
        <UiDialogPortal>
          <UiDialogBackdrop labelledBy={`${titleId}-dialog`} onClose={closeInviteDialog}>
            <UiDialogShell size="md" viewport="adaptiveMax">
              <UiDialogHeader appearance="plain" onClose={closeInviteDialog} title={t("organization.invite_title")} titleId={`${titleId}-dialog`} />
              <UiDialogBody className="space-y-4 px-5" scrollable>
                {link ? (
                  <UiField description={t("organization.invite_link_hint")} label={t("members.invite_link")}>
                    <div className="flex min-w-0 gap-2">
                      <UiInput aria-label={t("members.invite_link")} className="min-w-0 flex-1" readOnly value={link} />
                      <UiButton className="shrink-0 whitespace-nowrap" onClick={() => void copyLink()} type="button" variant="outline">
                        <Copy aria-hidden="true" className="h-4 w-4 shrink-0" />
                        <span className="inline-grid items-center justify-items-center">
                          <span aria-hidden={copied || undefined} className={copied ? "invisible col-start-1 row-start-1" : "col-start-1 row-start-1"}>
                            {t("members.invite_copy")}
                          </span>
                          <span aria-hidden={!copied || undefined} className={!copied ? "invisible col-start-1 row-start-1" : "col-start-1 row-start-1"}>
                            {t("organization.invite_copied")}
                          </span>
                        </span>
                      </UiButton>
                    </div>
                  </UiField>
                ) : (
                  <UiField description={t("organization.invite_role_hint")} label={t("members.role")}>
                    <UiSelectMenu
                      ariaLabel={t("members.role")}
                      disabled={pending}
                      onChange={(value) => setRole(value as "admin" | "member")}
                      options={status?.organization_role === "owner" ? [
                        { value: "member", label: t("settings.personal.role_member") },
                        { value: "admin", label: t("settings.personal.role_admin") },
                      ] : [{ value: "member", label: t("settings.personal.role_member") }]}
                      value={role}
                    />
                  </UiField>
                )}
                {actionFailed ? <UiInlineNotice message={t("members.invite_failed")} tone="danger" /> : null}
              </UiDialogBody>
              <UiDialogFooter appearance="plain">
                {link ? (
                  <UiButton onClick={closeInviteDialog} tone="primary" type="button" variant="solid">{t("common.close")}</UiButton>
                ) : (
                  <>
                    <UiButton disabled={pending} onClick={closeInviteDialog} type="button" variant="surface">{t("common.cancel")}</UiButton>
                    <UiButton disabled={pending} onClick={() => void create()} tone="primary" type="button" variant="solid">
                      {pending ? t("members.invite_creating") : t("members.invite_create")}
                    </UiButton>
                  </>
                )}
              </UiDialogFooter>
            </UiDialogShell>
          </UiDialogBackdrop>
        </UiDialogPortal>
      ) : null}
    </div>
  );
}

function isInvitationActive(invitation: ControlOrganizationInvitation): boolean {
  return !invitation.accepted_at && !invitation.revoked_at
    && new Date(invitation.expires_at).getTime() > Date.now();
}
