// INPUT: Memory Header 状态。
// OUTPUT: 可执行 Header 动作模型。
// POS: Memory 纯状态投影；live 更新决策已统一到 entities/document/revision-document-model。
import type { MemoryDocumentKind } from "@/types/memory/memory";

export type MemoryDocumentHeaderAction =
  | { disabled: boolean; kind: "edit" }
  | { cancelDisabled: boolean; kind: "editing"; saveDisabled: boolean; saving: boolean };

export interface MemoryDocumentHeaderModel {
  action: MemoryDocumentHeaderAction;
  deleteAction: { deleting: boolean; disabled: boolean; visible: boolean };
}

interface MemoryDocumentHeaderState {
  commandBusy: boolean;
  deleteBusy: boolean;
  deleting: boolean;
  dirty: boolean;
  documentKind: MemoryDocumentKind;
  editing: boolean;
  isSaving: boolean;
  revisionReady: boolean;
  runtimeWriting: boolean;
  saveBlocked: boolean;
}

export function buildMemoryDocumentHeaderModel(
  state: MemoryDocumentHeaderState,
): MemoryDocumentHeaderModel {
  return {
    action: state.editing
      ? {
          cancelDisabled: state.commandBusy,
          kind: "editing",
          saveDisabled: !state.dirty
            || state.commandBusy
            || state.runtimeWriting
            || state.saveBlocked
            || !state.revisionReady,
          saving: state.isSaving,
        }
      : {
          disabled: state.runtimeWriting || !state.revisionReady,
          kind: "edit",
        },
    deleteAction: {
      deleting: state.deleting,
      disabled: state.deleteBusy || state.runtimeWriting,
      visible: state.documentKind !== "index" && !state.editing,
    },
  };
}
