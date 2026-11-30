"use client";

/**
 * INPUT: 当前 Composer-owned 权限/计划请求、Agent 身份与响应动作。
 * OUTPUT: 工具类型、人话摘要、必要参数、直接说明做法的输入框和单一决策行组成的精简确认面；写了做法即按拒绝提交原话。
 * POS: Composer 人工介入的唯一确认视图；范围菜单按 request_id 重置且服从当前可提交状态，决定动作显式消费领域命中区配方。
 */
import {
  ChevronDown,
  FileText,
  Globe2,
  ListChecks,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  getPrimaryToolInputDetail,
  getReadablePermissionSuggestions,
} from "@/features/conversation/shared/message/blocks/tool/tool-block-model";
import {
  getToolInputSummary,
} from "@/features/conversation/shared/message/tool-activity";
import {
  createConfigurationSecretDraft,
  getConfigurationSecretDraftValues,
  hasCompleteConfigurationSecrets,
  selectConfigurationSecrets,
  updateConfigurationSecretDraft,
} from "@/lib/conversation/configuration-secret-permission";
import {
  type I18nContextValue,
  useI18n,
} from "@/shared/i18n/i18n-context";
import { useResettableState } from "@/shared/lib/react/use-resettable-state";
import { CONVERSATION_DECISION_ACTION_CLASS_NAME } from "../../../conversation-panel-styles";
import { UiButton } from "@/shared/ui/button/button";
import { UiSplitButton } from "@/shared/ui/button/split-button";
import { cn } from "@/shared/ui/class-name";
import { UiAgentAvatar } from "@/shared/ui/display/avatar";
import { UiInput } from "@/shared/ui/form/form-control";
import { PermissionRequestDetails } from "@/shared/ui/permission/permission-request-details";
import {
  UiActionMenu,
} from "@/shared/ui/menu/action-menu";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type {
  PendingPermission,
  PermissionDecisionPayload,
} from "@/types/conversation/interaction/permission";

import type { ComposerInteractionKind } from "./composer-interaction-model";
import {
  getPermissionToolTitleKey,
} from "./composer-permission-model";
import {
  ALLOW_ONCE_MENU_VALUE,
  ALLOW_TASK_MENU_VALUE,
  buildComposerPermissionScopeItems,
} from "./composer-permission-scope-items";
import { isImeKeyboardEvent } from "@/shared/lib/browser/ime-keyboard-event";

export interface ComposerPermissionSurfaceProps {
  interactionDisabled: boolean;
  kind: Exclude<ComposerInteractionKind, "question">;
  onResponse: (payload: PermissionDecisionPayload) => boolean;
  permission: PendingPermission;
  requesterAvatar?: string | null;
  requesterName?: string;
  total: number;
}

const TOOL_ICON_BY_NAME: Readonly<Record<string, LucideIcon>> = {
  Bash: SquareTerminal,
  Edit: FileText,
  MultiEdit: FileText,
  Read: FileText,
  WebFetch: Globe2,
  WebSearch: Globe2,
  Write: FileText,
};

export function ComposerPermissionSurface({
  interactionDisabled,
  kind,
  onResponse,
  permission,
  requesterAvatar,
  requesterName,
  total,
}: ComposerPermissionSurfaceProps) {
  const localization = useI18n();
  const { t } = localization;
  const [isScopeMenuOpen, setIsScopeMenuOpen] = useResettableState(
    false,
    permission.request_id,
  );
  const [feedback, setFeedback] = useResettableState("", permission.request_id);
  const trimmedFeedback = feedback.trim();
  const feedbackInputRef = useRef<HTMLInputElement>(null);
  const focusFeedback = (permission.configuration_secret_slots?.length ?? 0) === 0;
  // 每个新请求把焦点交给做法输入框，用户可以直接打字；需要填密钥时不抢焦点。
  // 输入框在确认卡下方常驻，用户正在别处写草稿时也不抢焦点，以免把半句话打进确认卡。
  useEffect(() => {
    if (focusFeedback && !isWritingElsewhere(feedbackInputRef.current)) {
      feedbackInputRef.current?.focus();
    }
  }, [focusFeedback, permission.request_id]);
  const [secretDraft, setSecretDraft] = useState(() =>
    createConfigurationSecretDraft(permission.request_id));
  const scopeMenuAnchorRef = useRef<HTMLButtonElement>(null);
  const presentation = buildPermissionPresentation(
    permission,
    kind,
    localization,
  );
  const isSandboxEscape = permission.permission_boundary === "sandbox_escape"
    || permission.risk_label === "沙箱外执行"
    || permission.risk_label === "Execution outside the sandbox";
  const sandboxFileTarget = isSandboxEscape
    ? readStringField(permission.tool_input, "file_path")
    : null;
  const secretSlots = permission.configuration_secret_slots ?? [];
  const secretValues = getConfigurationSecretDraftValues(
    secretDraft,
    permission.request_id,
  );
  const hasCompleteSecrets = hasCompleteConfigurationSecrets(
    secretSlots,
    secretValues,
  );
  useEffect(() => {
    setSecretDraft(createConfigurationSecretDraft(permission.request_id));
  }, [permission.request_id]);
  const scopeItems = useMemo(
    () => buildComposerPermissionScopeItems(
      permission,
      presentation.suggestions,
      requesterName,
      t,
    ),
    [
      permission,
      presentation.suggestions,
      requesterName,
      t,
    ],
  );
  const ToolIcon = presentation.icon;
  const hasScopeChoices = presentation.suggestions.length > 0
    || (permission.source === "automation" && permission.automation?.allow_task);
  const canChooseScope = !interactionDisabled && hasCompleteSecrets && Boolean(hasScopeChoices);
  useEffect(() => {
    if (!canChooseScope) setIsScopeMenuOpen(false);
  }, [canChooseScope, setIsScopeMenuOpen]);
  const decisionWidthClassName = hasScopeChoices
    ? "w-28"
    : "w-24";
  const respond = (
    decision: PermissionDecisionPayload["decision"],
    suggestionIndex?: number,
    automationScope?: PermissionDecisionPayload["automation_scope"],
  ) => {
    if (interactionDisabled) return false;
    const configurationSecrets = decision === "allow"
      ? selectConfigurationSecrets(secretSlots, secretValues)
      : undefined;
    if (
      decision === "allow"
      && secretSlots.length > 0
      && !configurationSecrets
    ) {
      return false;
    }
    const selectedSuggestion = suggestionIndex === undefined
      ? undefined
      : permission.suggestions?.[suggestionIndex];
    const accepted = onResponse({
      decision,
      request_id: permission.request_id,
      ...(decision === "deny" && trimmedFeedback ? { feedback: trimmedFeedback } : {}),
      ...(configurationSecrets
        ? { configuration_secrets: configurationSecrets }
        : {}),
      updated_permissions: selectedSuggestion
        ? [selectedSuggestion]
        : undefined,
      ...(permission.source === "automation"
        ? { automation_scope: automationScope ?? "once" }
        : {}),
    });
    if (accepted) {
      setIsScopeMenuOpen(false);
      setSecretDraft(createConfigurationSecretDraft(permission.request_id));
    }
    return accepted;
  };

  return (
    <div
      className="space-y-4"
      data-composer-permission-surface
    >
      <div className={cn(
        "flex min-w-0 items-center gap-2",
        getUiTypographyClassName({ role: "metadata", tone: "muted" }),
      )}>
        {requesterName ? (
          <>
            <UiAgentAvatar
              avatar={requesterAvatar}
              data-composer-interaction-requester
              name={requesterName}
              size="xs"
            />
            <span className={cn(
              "truncate",
              getUiTypographyClassName({ role: "metadata", tone: "strong", weight: "medium" }),
            )}>
              {requesterName}
            </span>
            <span aria-hidden className="text-(--text-soft)">·</span>
          </>
        ) : null}
        <ToolIcon aria-hidden className="h-4 w-4 shrink-0 text-(--icon-muted)" />
        <span className="truncate">{presentation.title}</span>
        {total > 1 ? (
          <span
            className={cn(
              "ml-auto shrink-0 tabular-nums",
              getUiTypographyClassName({ role: "caption", tone: "soft" }),
            )}
            data-composer-interaction-queue
          >
            1 / {total}
          </span>
        ) : null}
      </div>

      {isSandboxEscape ? (
        <PermissionRequestDetails
          description={t("composer.permission_sandbox_escape_description")}
          fields={sandboxFileTarget
            ? [
              {
                label: t("composer.permission_sandbox_escape_target"),
                value: sandboxFileTarget,
              },
              {
                label: t("composer.permission_sandbox_escape_working_directory"),
                value: extractWorkingDirectory(permission.summary),
              },
            ]
            : [
              {
                label: t("composer.permission_sandbox_escape_command"),
                value: readStringField(permission.tool_input, "command") ?? presentation.detail,
              },
              {
                label: t("composer.permission_sandbox_escape_working_directory"),
                value: extractWorkingDirectory(permission.summary),
              },
            ]}
          title={t("composer.permission_sandbox_escape_title")}
          tone="warning"
        />
      ) : (
        <div className="space-y-3">
          <p className={cn(
            "m-0",
            getUiTypographyClassName({ role: "body", tone: "strong" }),
          )}>
            {presentation.description}
          </p>
          {presentation.detail ? (
            <pre className={cn(
              "message-cjk-font m-0 max-h-28 overflow-auto whitespace-pre-wrap break-all",
              getUiTypographyClassName({ role: "code", tone: "muted" }),
            )}>
              {presentation.detail}
            </pre>
          ) : null}
        </div>
      )}

      {secretSlots.length > 0 ? (
        <fieldset
          className="surface-radius-md space-y-3 border border-(--divider-subtle-color) p-3"
          disabled={interactionDisabled}
        >
          <legend className={cn(
            "px-1",
            getUiTypographyClassName({ role: "metadata", tone: "strong", weight: "medium" }),
          )}>
            {t("composer.permission_configuration_secrets_title")}
          </legend>
          <p className={cn(
            "m-0",
            getUiTypographyClassName({ role: "caption", tone: "muted" }),
          )}>
            {t("composer.permission_configuration_secrets_description")}
          </p>
          <div className="space-y-3">
            {secretSlots.map((slot) => (
              <label
                className="block space-y-1.5"
                key={slot.id}
              >
                <span className={cn(
                  "block break-all",
                  getUiTypographyClassName({ role: "caption", tone: "default", weight: "medium" }),
                )}>
                  {slot.path}
                </span>
                <UiInput
                  autoComplete="new-password"
                  controlSize="lg"
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setSecretDraft((current) =>
                      updateConfigurationSecretDraft(
                        current,
                        permission.request_id,
                        slot.id,
                        value,
                      ));
                  }}
                  placeholder={t(
                    "composer.permission_configuration_secret_placeholder",
                  )}
                  spellCheck={false}
                  type="password"
                  value={secretValues[slot.id] ?? ""}
                  variant="surface"
                />
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      <UiInput
        aria-label={t("composer.permission_feedback_placeholder")}
        controlSize="lg"
        data-composer-permission-feedback
        disabled={interactionDisabled}
        onChange={(event) => setFeedback(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || isImeKeyboardEvent(event.nativeEvent) || !trimmedFeedback) return;
          event.preventDefault();
          respond("deny");
        }}
        placeholder={t("composer.permission_feedback_placeholder")}
        ref={feedbackInputRef}
        value={feedback}
        variant="surface"
      />

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <UiButton
          className={cn(CONVERSATION_DECISION_ACTION_CLASS_NAME, decisionWidthClassName)}
          data-composer-permission-action="deny"
          data-composer-permission-decision="deny"
          disabled={interactionDisabled}
          onClick={() => respond("deny")}
          size="sm"
          variant="surface"
        >
          {t(trimmedFeedback ? "composer.permission_deny_with_feedback" : "composer.permission_deny")}
        </UiButton>
        <UiSplitButton
          ariaLabel={t("composer.permission_allow_once")}
          className={cn("h-11 sm:h-8", decisionWidthClassName)}
          data-composer-permission-action="allow"
          mainAction={{
            children: t("composer.permission_allow_once"),
            disabled: interactionDisabled || !hasCompleteSecrets,
            onClick: () => respond("allow"),
            "data-composer-permission-decision": "allow",
          }}
          menuAction={hasScopeChoices ? {
            "aria-expanded": isScopeMenuOpen,
            "aria-haspopup": "menu",
            "aria-label": t("composer.permission_choose_scope"),
            children: <ChevronDown aria-hidden className="h-4 w-4" />,
            disabled: interactionDisabled || !hasCompleteSecrets,
            onClick: () => setIsScopeMenuOpen((current) => !current),
          } : undefined}
          menuButtonRef={scopeMenuAnchorRef}
        />
        <UiActionMenu
          align="end"
          anchorRef={scopeMenuAnchorRef}
          ariaLabel={t("composer.permission_scope_menu")}
          isOpen={isScopeMenuOpen && canChooseScope}
          items={scopeItems}
          minWidth={228}
          onClose={() => setIsScopeMenuOpen(false)}
          onSelect={(value) => {
            if (value === ALLOW_ONCE_MENU_VALUE) {
              respond("allow");
              return;
            }
            if (value === ALLOW_TASK_MENU_VALUE) {
              respond("allow", undefined, "task");
              return;
            }
            const suggestionIndex = Number(value);
            if (Number.isInteger(suggestionIndex) && permission.suggestions?.[suggestionIndex]) {
              respond("allow", suggestionIndex);
            }
          }}
          placement="top"
        />
      </div>
    </div>
  );
}

function buildPermissionPresentation(
  permission: PendingPermission,
  kind: Exclude<ComposerInteractionKind, "question">,
  localization: I18nContextValue,
) {
  const { t } = localization;
  const primaryDetail = getPrimaryToolInputDetail(
    permission.tool_input,
    localization,
  );
  const planDetail = readStringField(permission.tool_input, "plan");
  const detail = firstDistinctText(
    [planDetail, primaryDetail?.value, getToolInputSummary(permission.tool_input)],
    permission.summary,
  );
  const toolTitleKey = getPermissionToolTitleKey(permission.tool_name);
  const title = kind === "plan"
    ? t("composer.permission_plan_title")
    : toolTitleKey
      ? t(toolTitleKey)
      : permission.tool_name;
  return {
    description: permission.summary?.trim()
      || t("composer.permission_default_description", { title }),
    detail,
    icon: kind === "plan"
      ? ListChecks
      : TOOL_ICON_BY_NAME[permission.tool_name] ?? Wrench,
    suggestions: getReadablePermissionSuggestions(
      permission.suggestions,
      localization,
    ),
    title,
  };
}

function firstDistinctText(
  candidates: Array<string | null | undefined>,
  comparison?: string,
): string | null {
  const normalizedComparison = comparison?.trim();
  return candidates.find((candidate) => {
    const normalized = candidate?.trim();
    return normalized && normalized !== normalizedComparison;
  })?.trim() ?? null;
}

function readStringField(
  input: Record<string, unknown>,
  key: string,
): string | null {
  const value = input[key];
  return typeof value === "string" && value.trim()
    ? value.trim()
    : null;
}

function extractWorkingDirectory(summary?: string): string | null {
  const value = summary?.match(/Execution working directory:\s*["“]([^"”]+)["”]/)?.[1];
  return value?.trim() || null;
}

/** 当前焦点是确认卡外、已有内容的文本输入时，视为用户正在写别的东西。 */
function isWritingElsewhere(target: HTMLElement | null): boolean {
  const active = typeof document === "undefined" ? null : document.activeElement;
  if (!target || !(active instanceof HTMLElement) || active === target) {
    return false;
  }
  if (target.closest("[data-composer-interaction-surface]")?.contains(active)) {
    return false;
  }
  if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) {
    return active.value.trim().length > 0;
  }
  return active.isContentEditable && Boolean(active.textContent?.trim());
}
