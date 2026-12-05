/**
 * INPUT: A Channel mutation error plus the exact user operation being attempted.
 * OUTPUT: Machine-evidence classification and localized result/impact/recovery copy.
 * POS: Channel failure projection boundary; raw transport/provider text and IDs never leave it.
 */
import { projectMutationFailure } from "@/lib/error-message";
import type { I18nContextValue } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";

export type ChannelMutationOperation =
  | "account_delete" | "channel_delete" | "channel_save" | "login_start"
  | "pairing_create" | "pairing_delete" | "pairing_update" | "verify_code";

export type ChannelMutationEvidence = "accepted" | "committed" | "not_applied" | "unknown";

export interface ChannelOperationIssue {
  effect: ChannelMutationEvidence;
  impact: string;
  nextStep: string;
  operation: ChannelMutationOperation;
  title: string;
  tone: "error" | "warning";
}

const OPERATION_META: Record<ChannelMutationOperation, readonly [label: TranslationKey, impactStem: string]> = {
  account_delete: ["capability.channel_operation_account_delete", "channel_account_delete"],
  channel_delete: ["capability.channel_disconnect", "channel_delete"],
  channel_save: ["capability.channel_operation_channel_save", "channel_save"],
  login_start: ["capability.channel_operation_login_start", "channel_login_start"],
  pairing_create: ["capability.channel_operation_pairing_create", "channel_pairing_create"],
  pairing_delete: ["capability.pairing_delete", "channel_pairing_delete"],
  pairing_update: ["capability.channel_operation_pairing_update", "channel_pairing_update"],
  verify_code: ["capability.channel_operation_verify_code", "channel_verify_code"],
};

const EFFECT_COPY_KEYS: Record<ChannelMutationEvidence, readonly [title: TranslationKey, nextStep: TranslationKey]> = {
  accepted: ["subagents.action_accepted_title", "capability.channel_operation_accepted_next_step"],
  committed: ["capability.channel_operation_committed_title", "capability.channel_operation_committed_next_step"],
  not_applied: ["capability.channel_operation_not_applied_title", "capability.channel_operation_not_applied_next_step"],
  unknown: ["capability.channel_operation_unknown_title", "capability.channel_operation_unknown_next_step"],
};

export function buildChannelOperationIssue(
  error: unknown,
  operation: ChannelMutationOperation,
  t: I18nContextValue["t"],
): ChannelOperationIssue {
  // Only machine evidence is consumed so secrets and implementation text never become product copy.
  const { effect } = projectMutationFailure(error, t("capability.channel_operation_failed_fallback"));
  const [labelKey, impactStem] = OPERATION_META[operation];
  const [titleKey, nextStepKey] = EFFECT_COPY_KEYS[effect];
  return {
    effect,
    impact: t(`capability.${impactStem}_${effect}_impact` as TranslationKey),
    nextStep: t(nextStepKey),
    operation,
    title: t(titleKey, { operation: t(labelKey) }),
    tone: effect === "not_applied" ? "error" : "warning",
  };
}

export function channelOperationNeedsReconciliation(issue: ChannelOperationIssue): boolean {
  return issue.effect !== "not_applied";
}

export interface ChannelMutationRecoveryState<Intent> {
  check: "failed" | "not_checked" | "unproven";
  intent: Intent;
  issue: ChannelOperationIssue;
}

export function buildChannelRecoveryFeedback<Intent>(
  recovery: ChannelMutationRecoveryState<Intent>,
  t: I18nContextValue["t"],
  options: {
    onClear: () => void;
    onReconcile: () => void;
  },
) {
  const needsReconciliation = channelOperationNeedsReconciliation(recovery.issue);
  const unproven = recovery.check === "unproven";
  const failed = recovery.check === "failed";
  return {
    action: !needsReconciliation
      ? { label: t("capability.channel_continue_action"), onClick: options.onClear }
      : {
          label: unproven ? t("capability.connector_new_intent_action") : t("common.refresh"),
          onClick: unproven ? options.onClear : options.onReconcile,
        },
    dismissible: false,
    impact: unproven ? t("capability.channel_reconcile_unproven_impact") : recovery.issue.impact,
    nextStep: failed
      ? t("capability.channel_reconcile_failed_next_step")
      : unproven
        ? t("capability.channel_reconcile_unproven_next_step")
        : recovery.issue.nextStep,
    title: recovery.issue.title,
    tone: recovery.issue.tone,
  } as const;
}
