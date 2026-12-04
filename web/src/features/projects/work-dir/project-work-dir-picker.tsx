/**
 * INPUT: 工作目录选择控制器、当前选中目录、项目自身目录（设置时可重选）与外部字段错误。
 * OUTPUT: 桌面端「路径 + 选择文件夹」或网页端「候选目录列表 + 新建目录」的选择控件，错误就地显示。
 * POS: 项目工作目录选择纯视图；不提交项目，不解释目录规则。
 */
import { Check, Folder, FolderOpen, FolderPlus, LoaderCircle, RefreshCw } from "lucide-react";
import { useState } from "react";

import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { UiButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import { UiField, UiInput } from "@/shared/ui/form/form-control";
import { UiListRow } from "@/shared/ui/list/list-row";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import type { ProjectWorkDirPickerController } from "./use-project-work-dir-picker";

interface ProjectWorkDirPickerProps {
  controller: ProjectWorkDirPickerController;
  disabled?: boolean;
  errorKey?: TranslationKey | null;
  onChange: (workDir: string) => void;
  ownWorkDir?: string;
  value: string;
}

export function ProjectWorkDirPicker({
  controller,
  disabled = false,
  errorKey,
  onChange,
  ownWorkDir,
  value,
}: ProjectWorkDirPickerProps) {
  const { t } = useI18n();
  const shownErrorKey = errorKey ?? controller.errorKey;

  return (
    <UiField
      error={shownErrorKey ? t(shownErrorKey) : undefined}
      label={t("project.work_dir_label")}
      required
    >
      {controller.native ? (
        <NativeWorkDirPicker
          controller={controller}
          disabled={disabled}
          onChange={onChange}
          value={value}
        />
      ) : (
        <CandidateWorkDirPicker
          controller={controller}
          disabled={disabled}
          onChange={onChange}
          ownWorkDir={ownWorkDir}
          value={value}
        />
      )}
    </UiField>
  );
}

function NativeWorkDirPicker({
  controller,
  disabled,
  onChange,
  value,
}: Pick<ProjectWorkDirPickerProps, "controller" | "onChange" | "value"> & { disabled: boolean }) {
  const { t } = useI18n();
  return (
    <div className="flex min-w-0 items-center gap-2">
      <p
        className={cn(
          "min-w-0 flex-1 truncate font-mono",
          getUiTypographyClassName({ role: "metadata", tone: value ? "default" : "muted" }),
        )}
        title={value || undefined}
      >
        {value || t("project.work_dir_unselected")}
      </p>
      <UiButton
        disabled={disabled}
        onClick={async () => {
          const selected = await controller.chooseNative(value);
          if (selected) onChange(selected);
        }}
        size="sm"
        variant="outline"
      >
        <FolderOpen aria-hidden className="h-4 w-4" />
        {t(value ? "project.work_dir_change" : "project.work_dir_choose")}
      </UiButton>
    </div>
  );
}

function CandidateWorkDirPicker({
  controller,
  disabled,
  onChange,
  ownWorkDir,
  value,
}: Pick<ProjectWorkDirPickerProps, "controller" | "onChange" | "ownWorkDir" | "value"> & { disabled: boolean }) {
  const { t } = useI18n();
  const [newName, setNewName] = useState("");

  const createDirectory = async () => {
    const created = await controller.createCandidate(newName);
    if (created) {
      setNewName("");
      onChange(created.work_dir);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex h-44 flex-col">
        {controller.loading ? (
          <UiResourceState className="my-auto" size="sm" state="loading" title={t("common.loading")} variant="plain" />
        ) : controller.loadFailed ? (
          <UiResourceState
            className="my-auto"
            impact={t("state.read_failure_impact")}
            primaryAction={{
              icon: <RefreshCw className="h-3.5 w-3.5" />,
              label: t("state.retry"),
              onClick: () => void controller.reload(),
            }}
            size="sm"
            state="error"
            title={t("project.work_dir_candidates_failed")}
          />
        ) : controller.candidates.length === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-(--radius-control-md) border border-dashed border-(--divider-subtle-color) px-4 text-center">
            <p className={getUiTypographyClassName({ role: "metadata", tone: "muted" })}>
              {t("project.work_dir_candidates_empty")}
            </p>
          </div>
        ) : (
          <div className="soft-scrollbar flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto [scrollbar-gutter:stable]" role="listbox" aria-label={t("project.work_dir_label")}>
            {controller.candidates.map((candidate) => {
              const selected = candidate.work_dir === value;
              const taken = candidate.in_use && candidate.work_dir !== ownWorkDir;
              return (
                <UiListRow
                  active={selected}
                  aria-selected={selected}
                  density="dense"
                  disabled={disabled || taken}
                  key={candidate.work_dir}
                  leading={<Folder aria-hidden className="h-4 w-4 shrink-0 text-(--icon-default)" />}
                  meta={taken ? t("project.work_dir_in_use") : undefined}
                  onClick={() => onChange(candidate.work_dir)}
                  right={selected ? <Check aria-hidden className="h-4 w-4 shrink-0 text-(--primary)" /> : null}
                  role="option"
                  title={candidate.name}
                  tooltip={candidate.work_dir}
                />
              );
            })}
          </div>
        )}
      </div>
      <div className="flex items-center gap-2">
        <UiInput
          aria-label={t("project.work_dir_new_name")}
          className="min-w-0 flex-1"
          disabled={disabled || controller.creating}
          onChange={(event) => setNewName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void createDirectory();
            }
          }}
          placeholder={t("project.work_dir_new_name")}
          value={newName}
        />
        <UiButton
          aria-busy={controller.creating || undefined}
          disabled={disabled || controller.creating || !newName.trim()}
          onClick={() => void createDirectory()}
          size="sm"
          variant="outline"
        >
          {controller.creating
            ? <LoaderCircle aria-hidden className={getUiSpinnerClassName({ size: "sm" })} />
            : <FolderPlus aria-hidden className="h-4 w-4" />}
          {t("project.work_dir_create")}
        </UiButton>
      </div>
    </div>
  );
}
