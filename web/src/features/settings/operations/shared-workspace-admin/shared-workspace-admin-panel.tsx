// INPUT: 共享工作区与成员资源、权限及创建、刷新、授权命令。
// OUTPUT: 管理员共享工作区列表、成员权限表单和可恢复反馈。
// POS: Operations 共享工作区管理用例；不拥有通用表单或按钮视觉。

"use client";

import { SETTINGS_CONTENT_BODY_CLASS_NAME } from "@/features/settings/shared/settings-panel-ui";
import {
  Loader2,
  Plus,
  RefreshCw,
  UserPlus,
} from "lucide-react";
import { type FormEvent, useMemo } from "react";

import {
  SETTINGS_CONTROL_LABEL_CLASS_NAME,
  SETTINGS_ITEM_TITLE_CLASS_NAME,
} from "@/features/settings/shared/settings-panel-ui";
import { useAuth } from "@/shared/auth/auth-context";
import { useI18n } from "@/shared/i18n/i18n-context";
import { WorkspaceContentHeader } from "@/shared/ui/layout/workspace-content-header";
import { UiButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiDisclosure } from "@/shared/ui/disclosure/disclosure";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import { UiInput } from "@/shared/ui/form/form-control";
import { completeFeedbackBanner } from "@/shared/ui/feedback/feedback-banner-contract";
import { FeedbackBannerViewport } from "@/shared/ui/feedback/feedback-banner-viewport";
import { UiSelectMenu } from "@/shared/ui/menu/select-menu";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { SharedWorkspaceAccess, SharedWorkspace } from "@/types/settings/shared-workspace";

import {
  SHARED_WORKSPACE_ACCESS_VALUES,
  workspaceMemberDraftKey,
  workspaceMemberEntries,
  type SharedWorkspaceAdminViewModel,
} from "./shared-workspace-admin-model";
import { useSharedWorkspaceAdmin } from "./use-shared-workspace-admin";

interface SharedWorkspaceCardProps {
  model: SharedWorkspaceAdminViewModel;
  workspace: SharedWorkspace;
  onAddMember: (workspaceId: string) => Promise<void>;
  onChangeMemberDraft: (workspaceId: string, value: string) => void;
  onUpdateMember: (
    workspaceId: string,
    ownerUserId: string,
    access: SharedWorkspaceAccess,
  ) => Promise<boolean>;
}

function SharedWorkspaceCard({
  model,
  workspace,
  onAddMember,
  onChangeMemberDraft,
  onUpdateMember,
}: SharedWorkspaceCardProps) {
  const { t } = useI18n();
  const memberEntries = workspaceMemberEntries(workspace);
  const memberDraft = model.memberDrafts[workspaceMemberDraftKey(workspace.shared_workspace_id)] ?? "";
  const disabled = model.pendingKey !== null || model.mutationsBlocked;
  const accessOptions = useMemo(() => SHARED_WORKSPACE_ACCESS_VALUES.map((access) => ({
    label: t(`settings.shared_workspaces.access_${access}`),
    value: access,
  })), [t]);

  const handleAddMember = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onAddMember(workspace.shared_workspace_id);
  };

  return (
    <article className="border-t border-(--divider-subtle-color)">
      <div className="grid gap-3 px-3 pt-4 pb-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className={cn(
              "wrap-anywhere",
              SETTINGS_ITEM_TITLE_CLASS_NAME,
            )}>
              {workspace.shared_workspace_id}
            </p>
          </div>
          <p className={cn(
            "mt-1 break-all",
            getUiTypographyClassName({ role: "caption", tone: "soft" }),
          )}>
            {t("settings.shared_workspaces.root")}: {workspace.root}
          </p>
        </div>
      </div>

      <div className="px-3 pb-4">
        <div className="flex items-center gap-2">
          <p className={SETTINGS_ITEM_TITLE_CLASS_NAME}>
            {t("settings.shared_workspaces.members")}
          </p>
        </div>

        {memberEntries.length === 0 ? (
          <UiResourceState
            size="sm"
            state="empty"
            title={t("settings.shared_workspaces.members_empty")}
            variant="plain"
          />
        ) : (
          <div className="mt-3 divide-y divide-(--divider-subtle-color)">
            {memberEntries.map(([ownerUserId, access]) => {
              const pending =
                model.pendingKey === `member:${workspace.shared_workspace_id}:${ownerUserId}`;
              return (
                <div
                  key={ownerUserId}
                  className="grid gap-2 py-2.5 hover:bg-(--surface-interactive-hover-background) @min-[480px]/workspaces:grid-cols-[minmax(0,1fr)_160px] @min-[480px]/workspaces:items-center"
                >
                  <span className={cn(
                    "min-w-0 wrap-anywhere",
                    getUiTypographyClassName({ role: "supporting", tone: "default", weight: "medium" }),
                  )}>
                    {ownerUserId}
                  </span>
                  {model.canManageMembers ? (
                    <UiSelectMenu
                      ariaLabel={`${t("settings.shared_workspaces.access")}: ${ownerUserId}`}
                      disabled={disabled}
                      onChange={(value) => void onUpdateMember(
                        workspace.shared_workspace_id,
                        ownerUserId,
                        value as SharedWorkspaceAccess,
                      )}
                      allowLabelWrap
                      surface="plain"
                      options={accessOptions}
                      size="sm"
                      value={access}
                    />
                  ) : (
                    <span className={cn(
                      "px-3",
                      getUiTypographyClassName({ role: "caption", tone: "soft", weight: "semibold" }),
                    )}>
                      {pending
                        ? t("settings.shared_workspaces.updating")
                        : t(`settings.shared_workspaces.access_${access}`)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {model.canManageMembers ? (
          <form
            className="mt-3 grid gap-2 border-t border-(--divider-subtle-color) pt-3 @min-[480px]/workspaces:grid-cols-[minmax(0,1fr)_auto] @min-[480px]/workspaces:items-end"
            onSubmit={handleAddMember}
          >
            <label className="grid min-w-0 gap-1.5">
              <span className={SETTINGS_CONTROL_LABEL_CLASS_NAME}>
                {t("settings.shared_workspaces.member_owner_id")}
              </span>
              <UiInput
                variant="surface"
                disabled={disabled}
                onChange={(event) =>
                  onChangeMemberDraft(workspace.shared_workspace_id, event.target.value)}
                placeholder={t("settings.shared_workspaces.member_owner_placeholder")}
                value={memberDraft}
              />
            </label>
            <UiButton
              disabled={disabled || memberDraft.trim() === ""}
              size="md"
              tone="primary"
              type="submit"
              variant="solid"
            >
              {model.pendingKey === `member:${workspace.shared_workspace_id}:${memberDraft.trim()}` ? (
                <Loader2 className={getUiSpinnerClassName({ size: "sm" })} />
              ) : (
                <UserPlus className="h-3.5 w-3.5" />
              )}
              {t("settings.shared_workspaces.add_member")}
            </UiButton>
          </form>
        ) : (
          <p className={cn(
            "mt-3 border-t border-(--divider-subtle-color) pt-3",
            getUiTypographyClassName({ role: "caption", tone: "soft" }),
          )}>
            {t("settings.shared_workspaces.read_only_hint")}
          </p>
        )}
      </div>
    </article>
  );
}

export function SharedWorkspaceAdminPanel() {
  const { status } = useAuth();
  const { t } = useI18n();
  const controller = useSharedWorkspaceAdmin({
    canManageMembers: status?.role === "admin",
  });
  const { viewModel } = controller;
  const disabled = viewModel.loading
    || viewModel.pendingKey !== null
    || viewModel.mutationsBlocked;
  const refreshDisabled = viewModel.loading || viewModel.pendingKey !== null;

  const handleCreateSharedWorkspace = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void controller.createSharedWorkspace();
  };

  return (
    <>
      <div className="@container/workspaces grid min-w-0 gap-4">
        <WorkspaceContentHeader
          className="mb-0 max-sm:[&_h1]:hidden"
          title={t("settings.shared_workspaces.title")}
          actions={<UiButton disabled={refreshDisabled} onClick={() => void controller.refreshSharedWorkspaces()} size="sm" variant="text">
            <RefreshCw className={viewModel.loading ? getUiSpinnerClassName({ size: "sm" }) : "h-3.5 w-3.5"} />
            {t("settings.shared_workspaces.refresh")}
          </UiButton>}
        />
        <div className={`${SETTINGS_CONTENT_BODY_CLASS_NAME} grid gap-4`}>
        <UiDisclosure label={t("settings.shared_workspaces.create")} leading={<Plus className="h-4 w-4" />} variant="inline" className="[&>summary]:w-fit [&>summary]:max-w-full" contentClassName="border-t border-(--divider-subtle-color) pt-4 pb-3">
          <form
            className="grid items-end gap-3 @min-[480px]/workspaces:grid-cols-[minmax(0,1fr)_auto]"
            onSubmit={handleCreateSharedWorkspace}
          >
            <label className="grid min-w-0 gap-1.5">
              <span className={SETTINGS_CONTROL_LABEL_CLASS_NAME}>
                {t("settings.shared_workspaces.create_label")}
              </span>
              <UiInput
                variant="surface"
                disabled={disabled}
                onChange={(event) => controller.setNewSharedWorkspaceId(event.target.value)}
                placeholder={t("settings.shared_workspaces.create_placeholder")}
                value={viewModel.newSharedWorkspaceId}
              />
            </label>
            <UiButton
              disabled={disabled || viewModel.newSharedWorkspaceId.trim() === ""}
              size="md"
              tone="primary"
              type="submit"
              variant="solid"
            >
              {viewModel.pendingKey === "create-workspace" ? (
                <Loader2 className={getUiSpinnerClassName({ size: "sm" })} />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              {t("settings.shared_workspaces.create")}
            </UiButton>
          </form>
        </UiDisclosure>

        {viewModel.loading ? (
          <UiResourceState
            size="sm"
            state="loading"
            title={t("settings.shared_workspaces.loading")}
            variant="plain"
          />
        ) : viewModel.workspaces.length === 0 ? (
          <UiResourceState
            size="sm"
            state="empty"
            title={t("settings.shared_workspaces.empty")}
            variant="plain"
          />
        ) : (
          <div className="grid">
            {viewModel.workspaces.map((workspace) => (
              <SharedWorkspaceCard
                key={workspace.shared_workspace_id}
                model={viewModel}
                onAddMember={controller.addMember}
                onChangeMemberDraft={controller.changeMemberDraft}
                onUpdateMember={controller.updateMember}
                workspace={workspace}
              />
            ))}
          </div>
        )}
        </div>
      </div>

      <FeedbackBannerViewport
        item={viewModel.feedback
          ? completeFeedbackBanner(
            viewModel.feedback.tone === "success"
              ? {
                  message: viewModel.feedback.message,
                  onDismiss: controller.dismissFeedback,
                  title: viewModel.feedback.title,
                  tone: "success",
                }
              : {
                  action: viewModel.feedback.recoveryAction === "refresh"
                    ? {
                        label: t("state.retry"),
                        onClick: () => {
                          void controller.refreshSharedWorkspaces();
                        },
                      }
                    : undefined,
                  impact: viewModel.feedback.impact,
                  nextStep: viewModel.feedback.nextStep,
                  onDismiss: viewModel.feedback.blocksMutation
                    ? undefined
                    : controller.dismissFeedback,
                  title: viewModel.feedback.title,
                  tone: viewModel.feedback.tone,
                },
            {
              impact: t("feedback.unconfirmed_impact"),
            },
          )
          : null}
      />
    </>
  );
}
