/**
 * INPUT: 项目名称、指令的当前值与修改回调，可选的已选工作目录。
 * OUTPUT: 新建第二步的受控字段组：名称（必填，左侧是按名称生成的图标预览）与指令（可选，带长度上限）。
 * POS: 新建项目的资料字段；设置弹窗按栏目拆开使用 ProjectNameInput 与 ProjectInstructionsField。不提交、不校验目录。
 */
import { useId } from "react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { UiField, UiInput, UiTextarea } from "@/shared/ui/form/form-control";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { PROJECT_INSTRUCTIONS_MAX_LENGTH } from "@/types/project/project";

import { ProjectAvatar } from "../directory/project-avatar";

interface ProjectProfileFieldsProps {
  disabled: boolean;
  instructions: string;
  name: string;
  onInstructionsChange: (value: string) => void;
  onNameChange: (value: string) => void;
  workDir?: string;
}

export function ProjectProfileFields({
  disabled,
  instructions,
  name,
  onInstructionsChange,
  onNameChange,
  workDir,
}: ProjectProfileFieldsProps) {
  const { t } = useI18n();
  const nameId = useId();

  return (
    <div className="space-y-4">
      {workDir ? (
        <p
          className={cn("truncate font-mono", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}
          title={workDir}
        >
          {workDir}
        </p>
      ) : null}
      <UiField htmlFor={nameId} label={t("capability.custom_mcp_name")} required>
        <ProjectNameInput disabled={disabled} id={nameId} onChange={onNameChange} value={name} />
      </UiField>
      <ProjectInstructionsField disabled={disabled} onChange={onInstructionsChange} rows={6} value={instructions} />
    </div>
  );
}

/** 名称输入框，左侧是随名称实时变化的项目图标。 */
export function ProjectNameInput({
  disabled,
  id,
  onChange,
  value,
}: {
  disabled: boolean;
  id: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const { t } = useI18n();
  return (
    <div className="flex min-w-0 items-center gap-2">
      <ProjectAvatar name={value} size="sm" />
      <UiInput
        className="min-w-0 flex-1"
        disabled={disabled}
        id={id}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t("project.name_placeholder")}
        value={value}
      />
    </div>
  );
}

/** 项目指令：协调者每轮都会读到的规则，带字数计数与超限提示。 */
export function ProjectInstructionsField({
  disabled,
  onChange,
  rows,
  value,
}: {
  disabled: boolean;
  onChange: (value: string) => void;
  rows: number;
  value: string;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <UiField
      description={t("project.instructions_description", {
        count: value.length,
        max: PROJECT_INSTRUCTIONS_MAX_LENGTH,
      })}
      error={value.length > PROJECT_INSTRUCTIONS_MAX_LENGTH ? t("project.instructions_too_long") : undefined}
      htmlFor={id}
      label={t("project.instructions_label")}
    >
      <UiTextarea
        disabled={disabled}
        id={id}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t("project.instructions_placeholder")}
        rows={rows}
        value={value}
      />
    </UiField>
  );
}
