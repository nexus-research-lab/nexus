// INPUT: Preferences PATCH 与 Echo PUT 的成功、版本冲突、未确认结果、明确未写入与 owner 切换。
// OUTPUT: 证明两套 CAS 事务的锁定、对账、重应用与过期响应栅栏行为保持不变。
// POS: 设置 CAS 共用请求栅栏的行为回归；只替换 API 与鉴权身份，不模拟内部 ref。
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiRequestError, ApiTransportError } from "@/lib/api/core/http-error";
import { advanceAuthOwnerScopeGeneration, publishAuthOwnerScopeGeneration } from "@/shared/auth/auth-owner-generation";
import { I18nProvider } from "@/shared/i18n/i18n-provider";
import type { FailureCore } from "@/types/generated/protocol";
import type { UserPreferences } from "@/types/settings/preferences";

const api = vi.hoisted(() => ({
  getEcho: vi.fn(),
  getPreferences: vi.fn(),
  updateEcho: vi.fn(),
  updatePreferences: vi.fn(),
}));
vi.mock("@/lib/api/settings/preferences-api", () => ({
  getUserPreferencesApi: api.getPreferences,
  updateUserPreferencesApi: api.updatePreferences,
}));
vi.mock("@/lib/api/settings/echo-api", () => ({
  getEchoApi: api.getEcho,
  updateEchoApi: api.updateEcho,
}));
vi.mock("@/shared/auth/auth-context", () => ({
  useAuth: () => ({ status: { authenticated: true, user_id: "owner", username: "owner" } }),
}));

import { useEchoSettings } from "./use-echo-settings";
import { useUserPreferences } from "./use-user-preferences";

const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider>{children}</I18nProvider>;

function conflict(code: string): ApiRequestError {
  return new ApiRequestError("conflict", 409, { version: 1, code, effect: "not_applied", category: "conflict" } as unknown as FailureCore);
}
function notApplied(): ApiRequestError {
  return new ApiRequestError("rejected", 422, { version: 1, code: "invalid", effect: "not_applied", category: "validation" } as unknown as FailureCore);
}
function unknownResult(): ApiTransportError {
  return new ApiTransportError("lost", "response_interrupted", "unknown");
}
function preferences(overrides: Partial<UserPreferences> = {}): UserPreferences {
  return { version: 3, emotion_enabled: false, echo_enabled: false, ...overrides } as UserPreferences;
}

beforeEach(() => {
  Object.values(api).forEach((mock) => mock.mockReset());
});
afterEach(() => vi.restoreAllMocks());

async function loadedPreferences() {
  api.getPreferences.mockResolvedValueOnce(preferences());
  const hook = renderHook(() => useUserPreferences(), { wrapper });
  await waitFor(() => expect(hook.result.current.writable).toBe(true));
  return hook;
}

it("saves Preferences at the authoritative version and publishes the response", async () => {
  const { result } = await loadedPreferences();
  api.updatePreferences.mockResolvedValueOnce(preferences({ version: 4, emotion_enabled: true }));
  await act(async () => { result.current.updatePreferences((current) => ({ ...current, emotion_enabled: true })); });
  expect(api.updatePreferences).toHaveBeenCalledWith(expect.objectContaining({ emotion_enabled: true }), { expectedVersion: 3 });
  await waitFor(() => expect(result.current.saving).toBe(false));
  expect(result.current.preferences.version).toBe(4);
  expect(result.current.writable).toBe(true);
  expect(result.current.feedback).toBeNull();
});

it("locks Preferences after a version conflict until a read lets the draft be reapplied", async () => {
  const { result } = await loadedPreferences();
  api.updatePreferences.mockRejectedValueOnce(conflict("preferences.version_conflict"));
  await act(async () => { result.current.updatePreferences((current) => ({ ...current, emotion_enabled: true })); });
  await waitFor(() => expect(result.current.feedback?.tone).toBe("warning"));
  expect(result.current.writable).toBe(false);
  expect(result.current.hasUnresolvedMutation).toBe(true);
  expect(result.current.preferences.emotion_enabled).toBe(true);

  api.getPreferences.mockResolvedValueOnce(preferences({ version: 5 }));
  act(() => result.current.recovery.checkLatest());
  await waitFor(() => expect(result.current.recovery.canCompare).toBe(true));

  api.updatePreferences.mockResolvedValueOnce(preferences({ version: 6, emotion_enabled: true }));
  await act(async () => { result.current.recovery.reapplyDraft(); });
  expect(api.updatePreferences).toHaveBeenLastCalledWith(expect.objectContaining({ emotion_enabled: true }), { expectedVersion: 5 });
  await waitFor(() => expect(result.current.writable).toBe(true));
  expect(result.current.hasUnresolvedMutation).toBe(false);
});

it("confirms an unknown Preferences result as committed when the read already matches", async () => {
  const { result } = await loadedPreferences();
  api.updatePreferences.mockRejectedValueOnce(unknownResult());
  await act(async () => { result.current.updatePreferences((current) => ({ ...current, emotion_enabled: true })); });
  await waitFor(() => expect(result.current.hasUnresolvedMutation).toBe(true));
  api.getPreferences.mockResolvedValueOnce(preferences({ version: 4, emotion_enabled: true }));
  act(() => result.current.recovery.checkLatest());
  await waitFor(() => expect(result.current.feedback?.tone).toBe("success"));
  expect(result.current.writable).toBe(true);
  expect(result.current.recovery.checking).toBe(false);
});

it("drops a Preferences save that resolves after the auth owner changed", async () => {
  const { result } = await loadedPreferences();
  let resolve!: (value: UserPreferences) => void;
  api.updatePreferences.mockReturnValueOnce(new Promise((next) => { resolve = next; }));
  act(() => { result.current.updatePreferences((current) => ({ ...current, emotion_enabled: true })); });
  expect(result.current.saving).toBe(true);
  advanceAuthOwnerScopeGeneration();
  publishAuthOwnerScopeGeneration();
  await act(async () => { resolve(preferences({ version: 9, emotion_enabled: true })); });
  expect(result.current.preferences.version).not.toBe(9);
});

function renderEcho(aggregate = { enabled: false, version: 3 }) {
  const onAggregateSnapshot = vi.fn();
  const hook = renderHook(
    (props: { aggregate: { enabled: boolean; version: number } | null; loading: boolean }) => useEchoSettings({
      aggregate: props.aggregate,
      aggregateLoading: props.loading,
      blocked: false,
      onAggregateSnapshot,
    }),
    { initialProps: { aggregate: aggregate as { enabled: boolean; version: number } | null, loading: false }, wrapper },
  );
  return { ...hook, onAggregateSnapshot };
}

it("saves Echo at the aggregate version and hands the snapshot back", async () => {
  const { result, onAggregateSnapshot } = renderEcho();
  await waitFor(() => expect(result.current.disabled).toBe(false));
  api.updateEcho.mockResolvedValueOnce({ enabled: true, version: 4 });
  await act(async () => { result.current.handleEnabledChange(true); });
  expect(api.updateEcho).toHaveBeenCalledWith({ enabled: true }, { expectedVersion: 3 });
  expect(onAggregateSnapshot).toHaveBeenCalledWith(3, { enabled: true, version: 4 });
  expect(result.current.enabled).toBe(true);
  expect(result.current.saving).toBe(false);
});

it("reverts Echo on a confirmed rejection and reconciles a conflict before reapplying", async () => {
  const { result } = renderEcho();
  await waitFor(() => expect(result.current.disabled).toBe(false));
  api.updateEcho.mockRejectedValueOnce(notApplied());
  await act(async () => { result.current.handleEnabledChange(true); });
  expect(result.current.enabled).toBe(false);
  expect(result.current.feedback?.tone).toBe("error");
  expect(result.current.disabled).toBe(false);

  api.updateEcho.mockRejectedValueOnce(conflict("echo.version_conflict"));
  await act(async () => { result.current.handleEnabledChange(true); });
  expect(result.current.feedback?.tone).toBe("warning");
  expect(result.current.recovery.canCheckLatest).toBe(true);
  expect(result.current.disabled).toBe(true);

  api.getEcho.mockResolvedValueOnce({ enabled: false, version: 5 });
  await act(async () => { result.current.recovery.checkLatest(); });
  await waitFor(() => expect(result.current.recovery.canCompare).toBe(true));

  api.updateEcho.mockResolvedValueOnce({ enabled: true, version: 6 });
  await act(async () => { result.current.recovery.reapplyChange(); });
  expect(api.updateEcho).toHaveBeenLastCalledWith({ enabled: true }, { expectedVersion: 5 });
  expect(result.current.feedback?.tone).toBe("success");
  expect(result.current.hasUnresolvedMutation).toBe(false);
});

it("resets in-flight Echo work when the aggregate reloads", async () => {
  const { result, rerender } = renderEcho();
  await waitFor(() => expect(result.current.disabled).toBe(false));
  let resolve!: (value: { enabled: boolean; version: number }) => void;
  api.updateEcho.mockReturnValueOnce(new Promise((next) => { resolve = next; }));
  act(() => result.current.handleEnabledChange(true));
  expect(result.current.saving).toBe(true);
  rerender({ aggregate: null, loading: true });
  expect(result.current.saving).toBe(false);
  await act(async () => { resolve({ enabled: true, version: 4 }); });
  expect(result.current.enabled).toBe(false);
  rerender({ aggregate: { enabled: false, version: 7 }, loading: false });
  await waitFor(() => expect(result.current.disabled).toBe(false));
});
