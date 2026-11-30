/**
 * INPUT: 当前记忆文档、编辑状态、实时写入状态与操作。
 * OUTPUT: 可读摘要标题、更新时间和真实编辑/删除动作。
 * POS: 记忆正文唯一 Header；内部路径只保留为悬停诊断。
 */
import { UiTooltip } from "@/shared/ui/overlay/tooltip";
import {
  ArrowLeft,
  LoaderCircle,
  Pencil,
  Save,
  Trash2,
  X,
} from "lucide-react";

import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { Locale } from "@/shared/i18n/locale-settings";
import { UiButton, UiIconButton } from "@/shared/ui/button/button";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import type { MemoryDocument } from "@/types/memory/memory";

import { formatMemoryModifiedTime } from "../memory-utils";
import { getMemoryDocumentDisplayTitle } from "../catalog/memory-catalog-presentation";
import {
  buildMemoryDocumentHeaderModel,
  type MemoryDocumentHeaderAction,
} from "./memory-document-model";

interface MemoryDocumentHeaderController {
  cancelEditing: () => void;
  dirty: boolean;
  editing: boolean;
  isReconciling: boolean;
  isSaving: boolean;
  revision: string | null;
  save: () => Promise<void>;
  saveBlocked: boolean;
  startEditing: () => void;
}

interface MemoryDocumentHeaderProps {
  controller: MemoryDocumentHeaderController;
  deleteBusy: boolean;
  deleting: boolean;
  document: MemoryDocument;
  locale: Locale;
  onBack: () => void;
  onDelete: () => void;
  runtimeWriting: boolean;
}

export function MemoryDocumentHeader({
  controller,
  deleteBusy,
  deleting,
  document,
  locale,
  onBack,
  onDelete,
  runtimeWriting,
}: MemoryDocumentHeaderProps) {
  const { t } = useI18n();
  const model = buildMemoryDocumentHeaderModel({
    commandBusy: controller.isSaving || controller.isReconciling,
    deleteBusy,
    deleting,
    dirty: controller.dirty,
    documentKind: document.kind,
    editing: controller.editing,
    isSaving: controller.isSaving,
    revisionReady: Boolean(controller.revision),
    runtimeWriting,
    saveBlocked: controller.saveBlocked,
  });
  return (
    <div className="shrink-0">
      <div className="nexus-memory-document-content flex min-h-[60px] items-center gap-3 py-3">
        <UiIconButton
          aria-label={t("capability.memory_back_to_directory")}
          className="nexus-memory-compact-only"
          onClick={onBack}
          size="md"
          title={t("capability.memory_back_to_directory")}
          variant="ghost"
        >
          <ArrowLeft className="h-4 w-4" />
        </UiIconButton>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <UiTooltip label={document.path}><h2
              className={cn("truncate", getUiTypographyClassName({ role: "sectionTitle", tone: "strong", weight: "semibold" }))}

            >
              {getMemoryDocumentDisplayTitle(document)}
            </h2></UiTooltip>
            {runtimeWriting ? <MemoryRuntimeWritingStatus /> : null}
          </div>
          <div className={cn("mt-0.5", getUiTypographyClassName({ role: "caption", tone: "soft" }))}>
            {formatMemoryModifiedTime(document.modified_at, locale)}
          </div>
        </div>
        <MemoryHeaderActions
          action={model.action}
          controller={controller}
          deleteAction={model.deleteAction}
          onDelete={onDelete}
        />
      </div>
    </div>
  );
}

function MemoryRuntimeWritingStatus() {
  const { t } = useI18n();
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1", getUiTypographyClassName({ role: "caption", tone: "brand", weight: "medium" }))}>
      <LoaderCircle
        className={getUiSpinnerClassName({ size: "xs", tone: "primary" })}
      />
      {t("capability.memory_runtime_writing")}
    </span>
  );
}

function MemoryHeaderActions({
  action,
  controller,
  deleteAction,
  onDelete,
}: {
  action: MemoryDocumentHeaderAction;
  controller: MemoryDocumentHeaderController;
  deleteAction: ReturnType<typeof buildMemoryDocumentHeaderModel>["deleteAction"];
  onDelete: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {action.kind === "edit" ? (
        <UiIconButton
          aria-label={t("common.edit")}
          disabled={action.disabled}
          onClick={controller.startEditing}
          size="md"
          title={t("common.edit")}
          variant="ghost"
        >
          <Pencil className="h-4 w-4" />
        </UiIconButton>
      ) : (
        <MemoryEditingActions action={action} controller={controller} />
      )}
      {deleteAction.visible ? (
        <UiIconButton
          aria-label={t("capability.memory_delete")}
          disabled={deleteAction.disabled}
          onClick={onDelete}
          size="md"
          title={t("capability.memory_delete")}
          tone="danger"
          variant="ghost"
        >
          {deleteAction.deleting ? (
            <LoaderCircle className={getUiSpinnerClassName({ size: "md" })} />
          ) : (
            <Trash2 className="h-4 w-4" />
          )}
        </UiIconButton>
      ) : null}
    </div>
  );
}

function MemoryEditingActions({
  action,
  controller,
}: {
  action: Extract<MemoryDocumentHeaderAction, { kind: "editing" }>;
  controller: MemoryDocumentHeaderController;
}) {
  const { t } = useI18n();
  const SaveIcon = action.saving ? LoaderCircle : Save;
  return (
    <>
      <UiButton
        disabled={action.saveDisabled}
        onClick={() => void controller.save()}
        size="sm"
      >
        <SaveIcon
          className={action.saving
            ? getUiSpinnerClassName({ size: "sm" })
            : "h-3.5 w-3.5"}
        />
        {t("common.save")}
      </UiButton>
      <UiIconButton
        aria-label={t("common.cancel")}
        disabled={action.cancelDisabled}
        onClick={controller.cancelEditing}
        size="md"
        title={t("common.cancel")}
        variant="ghost"
      >
        <X className="h-4 w-4" />
      </UiIconButton>
    </>
  );
}
