/**
 * INPUT: 个人资料读取、头像保存、密码修改及当前认证状态刷新结果。
 * OUTPUT: 保留资料/密码草稿，未知 mutation 独立锁定重复提交；密码通过 durable exact request 回执核对。
 * POS: 个人设置可靠性控制器；不透传服务端或网络异常细节。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  changePasswordApi,
  getPasswordChangeReceiptApi,
  getPersonalProfileApi,
  settlePasswordChangeNotAppliedApi,
  updatePersonalProfileApi,
  type PersonalProfile,
} from "@/lib/api/account/auth-api";
import { projectMutationFailure, type MutationFailure } from "@/lib/error-message";
import { useAuth } from "@/shared/auth/auth-context";
import { isAuthOwnerScopeGenerationCurrent } from "@/shared/auth/auth-owner-generation";
import { useAuthOwnerScopeGeneration } from "@/shared/lib/react/use-owner-fenced-request";
import { useI18n } from "@/shared/i18n/i18n-context";

import {
  createPasswordChangeRequestID,
  forgetPendingPasswordChangeRequest,
  readPendingPasswordChangeRequest,
  rememberPendingPasswordChangeRequest,
} from "./password-change-receipt";
import {
  EMPTY_PASSWORD_DRAFT,
  buildPersonalControllerPresentation,
  hasPasswordDraftInput,
  updatePasswordDraft,
  type PasswordDraft,
  type PasswordField,
  type PersonalSettingsFeedback,
} from "./personal-settings-model";

export function usePersonalSettingsController() {
  const { t } = useI18n();
  const { refreshStatus } = useAuth();
  const ownerGeneration = useAuthOwnerScopeGeneration();
  const [profile, setProfile] = useState<PersonalProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [passwordDraft, setPasswordDraft] = useState<PasswordDraft>(EMPTY_PASSWORD_DRAFT);
  const [isSubmittingPassword, setIsSubmittingPassword] = useState(false);
  const [isSavingAvatar, setIsSavingAvatar] = useState(false);
  const [avatarMutationBlocked, setAvatarMutationBlocked] = useState(false);
  const [passwordMutationBlocked, setPasswordMutationBlocked] = useState(false);
  const [passwordMutationRequestID, setPasswordMutationRequestID] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<PersonalSettingsFeedback | null>(null);
  const profileLoadingRef = useRef(false);
  const profileRequestRef = useRef(0);
  const profileOwnerGenerationRef = useRef(ownerGeneration);
  const reloadProfileRef = useRef<() => void>(() => {});
  const reconcilePasswordRef = useRef<() => void>(() => {});
  const retryPasswordRef = useRef<() => void>(() => {});
  const abandonPasswordRef = useRef<() => void>(() => {});
  const scopeCurrent = profileOwnerGenerationRef.current === ownerGeneration;
  const scopedProfile = scopeCurrent ? profile : null;
  const scopedPasswordDraft = scopeCurrent ? passwordDraft : EMPTY_PASSWORD_DRAFT;
  const presentation = useMemo(() => buildPersonalControllerPresentation(
    scopedProfile, scopedPasswordDraft, isLoading, isSavingAvatar, isSubmittingPassword, t,
  ), [isLoading, isSavingAvatar, isSubmittingPassword, scopedPasswordDraft, scopedProfile, t]);

  const loadProfile = useCallback(() => {
    if (profileLoadingRef.current) return;
    profileLoadingRef.current = true;
    if (profileOwnerGenerationRef.current !== ownerGeneration) {
      profileOwnerGenerationRef.current = ownerGeneration;
      setProfile(null);
      setPasswordDraft(EMPTY_PASSWORD_DRAFT);
      setAvatarMutationBlocked(false);
      setPasswordMutationBlocked(false);
      setPasswordMutationRequestID(null);
      setFeedback(null);
      setIsSavingAvatar(false);
      setIsSubmittingPassword(false);
    }
    const requestId = profileRequestRef.current + 1;
    profileRequestRef.current = requestId;
    setIsLoading(true);
    void getPersonalProfileApi()
      .then((result) => {
        if (profileRequestRef.current !== requestId || !isAuthOwnerScopeGenerationCurrent(ownerGeneration)) return;
        setProfile(result);
        const pendingRequestID = readPendingPasswordChangeRequest(result.user.user_id);
        if (pendingRequestID) {
          setPasswordMutationRequestID(pendingRequestID);
          setPasswordMutationBlocked(true);
          setFeedback(passwordReceiptActionFeedback(
            t, "settings.personal.password_unknown_impact", "settings.personal.password_reconcile",
            () => reconcilePasswordRef.current(),
          ));
        }
        setFeedback((current) => (current?.tone === "error" ? null : current));
      })
      .catch(() => {
        if (profileRequestRef.current !== requestId || !isAuthOwnerScopeGenerationCurrent(ownerGeneration)) return;
        setFeedback({
          action: { label: t("state.retry"), onClick: () => reloadProfileRef.current() },
          impact: t("settings.personal.load_failed_impact"),
          title: t("settings.providers.load_failed_title"),
          tone: "error",
        });
      })
      .finally(() => {
        if (profileRequestRef.current === requestId && isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
          profileLoadingRef.current = false;
          setIsLoading(false);
        }
      });
  }, [ownerGeneration, t]);
  reloadProfileRef.current = loadProfile;

  useEffect(() => {
    loadProfile();
    return () => {
      profileRequestRef.current += 1;
      profileLoadingRef.current = false;
    };
  }, [loadProfile]);

  const startNewAvatarIntent = useCallback(() => {
    setAvatarMutationBlocked(false);
    setFeedback(null);
  }, []);

  const finalizeCommittedPassword = useCallback(async () => {
    setPasswordDraft(EMPTY_PASSWORD_DRAFT);
    setPasswordMutationBlocked(false);
    setPasswordMutationRequestID(null);
    try {
      await refreshStatus();
      setFeedback({
        message: t("settings.personal.save_success_message"),
        title: t("settings.personal.save_success_title"),
        tone: "success",
      });
    } catch {
      if (isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
        setFeedback({
          impact: t("settings.personal.password_committed_impact"),
          nextStep: t("settings.personal.password_committed_next_step"),
          title: t("settings.personal.password_refresh_failed_title"),
          tone: "warning",
        });
      }
    }
  }, [ownerGeneration, refreshStatus, t]);

  const saveAvatar = useCallback(async (nextAvatar: string) => {
    if (
      !scopeCurrent || !isAuthOwnerScopeGenerationCurrent(ownerGeneration)
      || !profile?.can_update_profile || avatarMutationBlocked || isSavingAvatar
      || nextAvatar === (profile.user.avatar ?? "")
    ) {
      return;
    }
    setIsSavingAvatar(true);
    setFeedback(null);
    try {
      await updatePersonalProfileApi({ authMethod: profile.user.auth_method, avatar: nextAvatar });
    } catch (error) {
      if (!isAuthOwnerScopeGenerationCurrent(ownerGeneration)) return;
      const failure = projectMutationFailure(error, t("settings.personal.avatar_save_failed_message"));
      if (failure.effect === "committed") {
        setProfile((current) => (current ? { ...current, user: { ...current.user, avatar: nextAvatar } } : current));
      }
      const blocked = failure.effect !== "not_applied" && failure.effect !== "committed";
      setAvatarMutationBlocked(blocked);
      setFeedback(withNewIntentAction(
        buildPersonalMutationFailure(failure, "avatar", t),
        blocked ? { label: t("settings.personal.avatar_new_intent"), onClick: startNewAvatarIntent } : undefined,
      ));
      setIsSavingAvatar(false);
      return;
    }
    if (!isAuthOwnerScopeGenerationCurrent(ownerGeneration)) return;
    setProfile((current) => (current ? { ...current, user: { ...current.user, avatar: nextAvatar } } : current));
    setAvatarMutationBlocked(false);
    try {
      await refreshStatus();
      setFeedback({
        message: t("settings.personal.avatar_save_success_message"),
        title: t("settings.personal.save_success_title"),
        tone: "success",
      });
    } catch {
      if (isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
        setFeedback({
          impact: t("state.committed_refresh_impact"),
          nextStep: t("state.committed_refresh_next_step"),
          title: t("settings.personal.profile_refresh_failed_title"),
          tone: "warning",
        });
      }
    } finally {
      if (isAuthOwnerScopeGenerationCurrent(ownerGeneration)) setIsSavingAvatar(false);
    }
  }, [avatarMutationBlocked, isSavingAvatar, ownerGeneration, profile, refreshStatus, scopeCurrent, startNewAvatarIntent, t]);

  const runPasswordMutation = useCallback(async (requestID: string, userID: string) => {
    setIsSubmittingPassword(true);
    setFeedback(null);
    setPasswordMutationRequestID(requestID);
    rememberPendingPasswordChangeRequest(userID, requestID);
    try {
      await changePasswordApi({
        current_password: scopedPasswordDraft.currentPassword,
        new_password: scopedPasswordDraft.newPassword,
        request_id: requestID,
      });
    } catch (error) {
      const failure = projectMutationFailure(error, t("settings.personal.save_failed_message"));
      const blocked = failure.effect !== "not_applied" && failure.effect !== "committed";
      if (!blocked) forgetPendingPasswordChangeRequest(userID, requestID);
      if (!isAuthOwnerScopeGenerationCurrent(ownerGeneration)) return;
      setPasswordMutationBlocked(blocked);
      if (failure.effect === "committed") setPasswordDraft(EMPTY_PASSWORD_DRAFT);
      if (!blocked) setPasswordMutationRequestID(null);
      setFeedback(blocked
        ? passwordReceiptActionFeedback(t, "settings.personal.password_unknown_impact", "settings.personal.password_reconcile", () => reconcilePasswordRef.current())
        : buildPersonalMutationFailure(failure, "password", t));
      setIsSubmittingPassword(false);
      return;
    }
    forgetPendingPasswordChangeRequest(userID, requestID);
    if (!isAuthOwnerScopeGenerationCurrent(ownerGeneration)) return;
    try {
      await finalizeCommittedPassword();
    } finally {
      if (isAuthOwnerScopeGenerationCurrent(ownerGeneration)) setIsSubmittingPassword(false);
    }
  }, [finalizeCommittedPassword, ownerGeneration, scopedPasswordDraft, t]);

  const submitPassword = useCallback(async () => {
    if (
      !scopeCurrent || !isAuthOwnerScopeGenerationCurrent(ownerGeneration)
      || passwordMutationBlocked || presentation.validationError || isSubmittingPassword
    ) {
      if (presentation.validationError) {
        setFeedback({
          impact: t("state.validation_failure_impact"),
          nextStep: t("state.validation_failure_next_step"),
          title: t("settings.personal.save_failed_title"),
          tone: "error",
        });
      }
      return;
    }
    const userID = scopedProfile?.user.user_id ?? "";
    if (!userID) return;
    const pendingRequestID = readPendingPasswordChangeRequest(userID);
    if (pendingRequestID) {
      setPasswordMutationRequestID(pendingRequestID);
      setPasswordMutationBlocked(true);
      setFeedback(passwordReceiptActionFeedback(
        t, "settings.personal.password_unknown_impact", "settings.personal.password_reconcile",
        () => reconcilePasswordRef.current(),
      ));
      return;
    }
    await runPasswordMutation(createPasswordChangeRequestID(), userID);
  }, [isSubmittingPassword, ownerGeneration, passwordMutationBlocked, presentation.validationError, runPasswordMutation, scopeCurrent, scopedProfile, t]);

  const retryPassword = useCallback(async () => {
    const requestID = passwordMutationRequestID;
    const userID = scopedProfile?.user.user_id ?? "";
    if (!requestID || !userID || isSubmittingPassword || presentation.validationError || !isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
      return;
    }
    await runPasswordMutation(requestID, userID);
  }, [isSubmittingPassword, ownerGeneration, passwordMutationRequestID, presentation.validationError, runPasswordMutation, scopedProfile]);
  retryPasswordRef.current = () => { void retryPassword(); };

  const settlePasswordReceipt = useCallback(async (mode: "abandon" | "reconcile") => {
    const requestID = passwordMutationRequestID;
    const userID = scopedProfile?.user.user_id ?? "";
    if (!requestID || !userID || isSubmittingPassword || !isAuthOwnerScopeGenerationCurrent(ownerGeneration)) return;
    setIsSubmittingPassword(true);
    try {
      const receipt = mode === "abandon"
        ? await settlePasswordChangeNotAppliedApi(requestID)
        : await getPasswordChangeReceiptApi(requestID);
      if (receipt.request_id === requestID && receipt.effect !== "unknown") {
        forgetPendingPasswordChangeRequest(userID, requestID);
      }
      if (!isAuthOwnerScopeGenerationCurrent(ownerGeneration) || receipt.request_id !== requestID) return;
      if (receipt.effect === "committed") {
        await finalizeCommittedPassword();
        return;
      }
      if (receipt.effect === "not_applied") {
        setPasswordMutationBlocked(false);
        setPasswordMutationRequestID(null);
        setFeedback({
          impact: t("settings.personal.password_abandoned_impact"),
          nextStep: t("settings.personal.password_abandoned_next_step"),
          title: t("settings.personal.password_abandoned_title"),
          tone: "warning",
        });
        return;
      }
      if (mode === "reconcile") {
        setFeedback(hasPasswordDraftInput(scopedPasswordDraft) && !presentation.validationError
          ? passwordReceiptActionFeedback(t, "settings.personal.password_receipt_not_found_impact", "settings.personal.password_retry_same_request", () => retryPasswordRef.current())
          : passwordReceiptActionFeedback(t, "settings.personal.password_receipt_missing_draft_impact", "settings.personal.password_abandon_request", () => abandonPasswordRef.current()));
      } else {
        setFeedback(passwordReceiptActionFeedback(t, "settings.personal.password_unknown_impact", "settings.personal.password_reconcile", () => reconcilePasswordRef.current()));
      }
    } catch {
      if (isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
        setFeedback(passwordReceiptActionFeedback(t, "settings.personal.password_unknown_impact", "settings.personal.password_reconcile", () => reconcilePasswordRef.current()));
      }
    } finally {
      if (isAuthOwnerScopeGenerationCurrent(ownerGeneration)) setIsSubmittingPassword(false);
    }
  }, [finalizeCommittedPassword, isSubmittingPassword, ownerGeneration, passwordMutationRequestID, presentation.validationError, scopedPasswordDraft, scopedProfile, t]);

  abandonPasswordRef.current = () => { void settlePasswordReceipt("abandon"); };
  reconcilePasswordRef.current = () => { void settlePasswordReceipt("reconcile"); };

  const setPasswordField = useCallback((field: PasswordField, value: string) => {
    setPasswordDraft((current) => updatePasswordDraft(current, field, value));
  }, []);

  return {
    avatar: {
      canUpdate: presentation.avatarCanUpdate && !avatarMutationBlocked,
      isSaving: isSavingAvatar,
      save: saveAvatar,
      value: presentation.avatarValue,
    },
    feedback: {
      dismiss: () => setFeedback(null),
      value: scopeCurrent ? feedback : null,
    },
    password: {
      canChange: presentation.canChangePassword,
      canSubmit: presentation.canSubmitPassword && !passwordMutationBlocked,
      draft: scopedPasswordDraft,
      hasInput: hasPasswordDraftInput(scopedPasswordDraft),
      isSubmitting: isSubmittingPassword,
      mutationBlocked: passwordMutationBlocked,
      setField: setPasswordField,
      submit: submitPassword,
      validationError: presentation.validationError,
    },
    profile: {
      isLoading: isLoading || !scopeCurrent,
      value: scopedProfile,
    },
  };
}

type PersonalMutationKind = "avatar" | "password";
type PersonalSettingsFailureFeedback = Extract<PersonalSettingsFeedback, { tone: "error" | "warning" }>;
type Translate = ReturnType<typeof useI18n>["t"];

export function buildPersonalMutationFailure(
  failure: MutationFailure,
  kind: PersonalMutationKind,
  t: Translate,
): PersonalSettingsFailureFeedback {
  const isPassword = kind === "password";
  if (failure.effect === "not_applied") {
    return {
      impact: t(isPassword ? "settings.personal.password_not_applied_impact" : "settings.personal.avatar_not_applied_impact"),
      nextStep: t(isPassword ? "settings.personal.password_not_applied_next_step" : "settings.personal.avatar_not_applied_next_step"),
      title: t("settings.personal.save_failed_title"),
      tone: "error",
    };
  }
  if (failure.effect === "committed") {
    return {
      impact: t(isPassword ? "settings.personal.password_committed_impact" : "settings.personal.avatar_committed_impact"),
      nextStep: t(isPassword ? "settings.personal.password_committed_next_step" : "state.committed_refresh_next_step"),
      title: t(isPassword ? "settings.personal.password_refresh_failed_title" : "settings.personal.profile_refresh_failed_title"),
      tone: "warning",
    };
  }
  return {
    impact: t(isPassword ? "settings.personal.password_unknown_impact" : "settings.personal.avatar_unknown_impact"),
    nextStep: t(isPassword ? "settings.personal.password_unknown_next_step" : "settings.personal.avatar_unknown_next_step"),
    title: t(isPassword ? "settings.personal.password_unknown_title" : "settings.personal.avatar_unknown_title"),
    tone: "warning",
  };
}

function passwordReceiptActionFeedback(
  t: Translate,
  impactKey: "settings.personal.password_receipt_missing_draft_impact" | "settings.personal.password_receipt_not_found_impact" | "settings.personal.password_unknown_impact",
  actionKey: "settings.personal.password_abandon_request" | "settings.personal.password_reconcile" | "settings.personal.password_retry_same_request",
  onClick: () => void,
): PersonalSettingsFailureFeedback {
  return {
    action: { label: t(actionKey), onClick },
    impact: t(impactKey),
    title: t("settings.personal.password_unknown_title"),
    tone: "warning",
  };
}

function withNewIntentAction(
  feedback: PersonalSettingsFailureFeedback,
  action?: NonNullable<PersonalSettingsFeedback["action"]>,
): PersonalSettingsFailureFeedback {
  if (!action) return feedback;
  if ("nextStep" in feedback) {
    const { nextStep: _nextStep, ...withoutGuidance } = feedback;
    return { ...withoutGuidance, action };
  }
  return { ...feedback, action };
}
