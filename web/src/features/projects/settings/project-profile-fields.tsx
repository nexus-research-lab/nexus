/**
 * INPUT: 项目名称、目标、指令的当前值与修改回调，可选的已选工作目录。
 * OUTPUT: 名称（必填）、目标与指令（可选，带长度上限）的受控字段组。
 * POS: 新建第二步与设置弹窗共用的项目资料字段；不提交、不校验目录。
 */
import { useId } from "react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { UiField, UiInput, UiTextarea } from "@/shared/ui/form/form-control";
import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { PROJECT_INSTRUCTIONS_MAX_LENGTH } from "@/types/project/project";

interface ProjectProfileFieldsProps {
  disabled: boolean;
  goal: string;
  instructions: string;
  name: string;
  onGoalChange: (value: string) => void;
  onInstructionsChange: (value: string) => void;
  onNameChange: (value: string) => void;
  workDir?: string;
}

export function ProjectProfileFields({
  disabled,
  goal,
  instructions,
  name,
  onGoalChange,
  onInstructionsChange,
  onNameChange,
  workDir,
}: ProjectProfileFieldsProps) {
  const { t } = useI18n();
  const nameId = useId();
  const goalId = useId();
  const instructionsId = useId();
  const overLimit = instructions.length > PROJECT_INSTRUCTIONS_MAX_LENGTH;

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
      <UiField htmlFor={nameId} label={t("project.name_label")} required>
        <UiInput
          disabled={disabled}
          id={nameId}
          onChange={(event) => onNameChange(event.target.value)}
          placeholder={t("project.name_placeholder")}
          value={name}
        />
      </UiField>
      <UiField
        description={t("project.goal_description")}
        htmlFor={goalId}
        label={t("project.goal_label")}
      >
        <UiTextarea
          disabled={disabled}
          id={goalId}
          onChange={(event) => onGoalChange(event.target.value)}
          rows={2}
          value={goal}
        />
      </UiField>
      <UiField
        description={t("project.instructions_description", {
          count: instructions.length,
          max: PROJECT_INSTRUCTIONS_MAX_LENGTH,
        })}
        error={overLimit ? t("project.instructions_too_long") : undefined}
        htmlFor={instructionsId}
        label={t("project.instructions_label")}
      >
        <UiTextarea
          disabled={disabled}
          id={instructionsId}
          onChange={(event) => onInstructionsChange(event.target.value)}
          rows={6}
          value={instructions}
        />
      </UiField>
    </div>
  );
}
