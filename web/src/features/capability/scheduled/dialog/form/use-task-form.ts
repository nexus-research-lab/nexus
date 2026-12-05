import { useCallback, useMemo, useState } from "react";

import type {
  DeliveryTargetType,
  ExecutionMode,
  PermissionMode,
  ReplyMode,
  TargetType,
  TaskDestinationOption,
  TaskDialogSessionOption,
  TaskFormDraft,
} from "../scheduled-task-dialog-types";

export function useTaskForm(initialDraft: TaskFormDraft, onChange: () => void) {
  const [draft, setDraft] = useState(initialDraft);

  const hydrate = useCallback((nextDraft: TaskFormDraft) => setDraft(nextDraft), []);
  const update = useCallback((updater: (current: TaskFormDraft) => TaskFormDraft) => {
    setDraft(updater);
    onChange();
  }, [onChange]);

  // 只选择唯一的合法候选；不覆盖用户选择，不猜测多个聊天的用途。
  const resolveDefaultSessions = useCallback((
    execution: TaskDialogSessionOption[],
    delivery: TaskDialogSessionOption[],
  ) => {
    setDraft((current) => {
      const selectedSessionKey = current.selectedSessionKey
        || (current.executionMode === "existing" && execution.length === 1 && !execution[0].disabled ? execution[0].value : "");
      const sameTarget = current.targetType === current.deliveryTargetType && (current.targetType === "room"
        ? current.selectedRoomId === current.selectedDeliveryRoomId
        : current.selectedAgentId === current.selectedDeliveryAgentId);
      const matching = sameTarget && delivery.find((option) => option.value === selectedSessionKey && !option.disabled);
      const selectedReplySessionKey = current.selectedReplySessionKey || (current.replyMode === "selected"
        ? matching ? matching.value : delivery.length === 1 && !delivery[0].disabled ? delivery[0].value : ""
        : "");
      return selectedSessionKey === current.selectedSessionKey && selectedReplySessionKey === current.selectedReplySessionKey
        ? current
        : { ...current, selectedReplySessionKey, selectedSessionKey };
    });
  }, []);

  const resolveSelectedRoomIds = useCallback((values: { deliveryRoomId?: string; executionRoomId?: string }) => {
    setDraft((current) => {
      const selectedDeliveryRoomId = current.selectedDeliveryRoomId || values.deliveryRoomId?.trim() || "";
      const selectedRoomId = current.selectedRoomId || values.executionRoomId?.trim() || "";
      return selectedDeliveryRoomId === current.selectedDeliveryRoomId && selectedRoomId === current.selectedRoomId
        ? current
        : { ...current, selectedDeliveryRoomId, selectedRoomId };
    });
  }, []);

  const actions = useMemo(() => {
    const setField = <Key extends keyof TaskFormDraft>(key: Key, value: TaskFormDraft[Key]) => (
      update((current) => ({ ...current, [key]: value }))
    );
    const resetDelivery = (patch: Partial<TaskFormDraft>) => (
      update((current) => ({ ...current, ...patch, selectedDeliveryPresenterAgentId: "", selectedReplySessionKey: "" }))
    );
    return {
      resolveSelectedRoomIds,
      selectDelivery: (option: TaskDestinationOption | null) => update((current) => ({
        ...current,
        deliveryTargetType: option?.targetType ?? "agent",
        replyMode: option && current.executionMode !== "main" ? "selected" : "none",
        selectedDeliveryAgentId: option?.agentId ?? "",
        selectedDeliveryPresenterAgentId: "",
        selectedDeliveryRoomId: option?.roomId ?? "",
        selectedReplySessionKey: current.executionMode === "main" ? "" : option?.sessionKey ?? "",
      })),
      selectExecution: (option: TaskDestinationOption) => update((current) => ({
        ...current,
        dedicatedSessionKey: "",
        executionMode: option.sessionKey ? "existing" : "temporary",
        permissionMode: "copy",
        selectedAgentId: option.agentId,
        selectedRoomId: option.roomId,
        selectedSessionKey: option.sessionKey,
        targetType: option.targetType,
      })),
      setDedicatedSessionKey: (value: string) => setField("dedicatedSessionKey", value),
      setDeliveryTargetType: (value: DeliveryTargetType) => resetDelivery({ deliveryTargetType: value }),
      setEnabled: (value: boolean) => setField("enabled", value),
      setExecutionMode: (value: ExecutionMode) => update((current) => {
        const executionMode = current.targetType === "room" ? "existing" : value;
        return {
          ...current,
          executionMode,
          replyMode: executionMode === "main" ? "none" : current.replyMode,
          selectedReplySessionKey: executionMode === "main" ? "" : current.selectedReplySessionKey,
          selectedSessionKey: executionMode === "existing" ? current.selectedSessionKey : "",
        };
      }),
      setExpiresAt: (value: string) => setField("expiresAt", value),
      setInstruction: (value: string) => setField("instruction", value),
      setPermissionMode: (value: PermissionMode) => setField("permissionMode", value),
      setReplyMode: (value: ReplyMode) => update((current) => {
        const replyMode = current.executionMode === "main" ? "none" : value;
        return {
          ...current,
          replyMode,
          selectedDeliveryPresenterAgentId: replyMode === "selected" ? current.selectedDeliveryPresenterAgentId : "",
          selectedReplySessionKey: replyMode === "selected" ? current.selectedReplySessionKey : "",
        };
      }),
      setSelectedAgentId: (value: string) => update((current) => {
        const patch: Partial<TaskFormDraft> = {
          permissionMode: value.trim() !== current.selectedAgentId.trim() ? "copy" : current.permissionMode,
          selectedAgentId: value,
          ...(current.targetType === "agent"
            && current.deliveryTargetType === "agent"
            && current.selectedDeliveryAgentId === current.selectedAgentId
            ? { selectedDeliveryAgentId: value, selectedReplySessionKey: "" }
            : {}),
        };
        return current.targetType === "room"
          ? { ...current, ...patch }
          : { ...current, ...patch, selectedSessionKey: "" };
      }),
      setSelectedDeliveryAgentId: (value: string) => resetDelivery({ selectedDeliveryAgentId: value }),
      setSelectedDeliveryPresenterAgentId: (value: string) => setField("selectedDeliveryPresenterAgentId", value),
      setSelectedDeliveryRoomId: (value: string) => resetDelivery({ selectedDeliveryRoomId: value }),
      setSelectedReplySessionKey: (value: string) => update((current) => ({
        ...current,
        selectedDeliveryPresenterAgentId: "",
        selectedReplySessionKey: value,
      })),
      setSelectedRoomId: (value: string) => update((current) => ({
        ...current,
        permissionMode: value.trim() !== current.selectedRoomId.trim() ? "copy" : current.permissionMode,
        selectedAgentId: "",
        selectedRoomId: value,
        selectedSessionKey: "",
        ...(current.deliveryTargetType === "room" && current.selectedDeliveryRoomId === current.selectedRoomId
          ? { selectedDeliveryPresenterAgentId: "", selectedDeliveryRoomId: value, selectedReplySessionKey: "" }
          : {}),
      })),
      setSelectedSessionKey: (value: string) => update((current) => ({
        ...current,
        permissionMode: current.targetType === "room" && current.selectedAgentId ? "copy" : current.permissionMode,
        selectedAgentId: current.targetType === "room" ? "" : current.selectedAgentId,
        selectedSessionKey: value,
      })),
      setTargetType: (value: TargetType) => update((current) => {
        const targetType = current.executionKind === "script" ? "agent" : value;
        return {
          ...current,
          deliveryTargetType: targetType,
          executionMode: targetType === "room" ? "existing" : current.executionMode,
          permissionMode: targetType !== current.targetType ? "copy" : current.permissionMode,
          selectedAgentId: targetType === "room" ? "" : current.selectedAgentId,
          selectedDeliveryPresenterAgentId: "",
          selectedDeliveryRoomId: "",
          selectedReplySessionKey: "",
          selectedRoomId: targetType === "room" ? current.selectedRoomId : "",
          selectedSessionKey: "",
          targetType,
        };
      }),
      setTaskName: (value: string) => setField("taskName", value),
    };
  }, [resolveSelectedRoomIds, update]);

  return { actions, draft, hydrate, resolveDefaultSessions };
}
