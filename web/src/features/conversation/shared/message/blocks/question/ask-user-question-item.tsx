/**
 * INPUT: 单个结构化问题、当前回答草稿与编辑动作。
 * OUTPUT: 字母标记的行式选项组（主标签与说明分两行、行间分隔线）与按需展开的自定义回答。
 * POS: AskUserQuestion 交互面的单问题视图；分页与提交由 view 编排，草稿规则归模型。
 */
import { useEffect, useId, useRef, useState } from "react";
import { Check } from "lucide-react";

import { useTextareaHeight } from "@/shared/lib/react/use-textarea-height";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { UserQuestion } from "@/types/conversation/interaction/ask-user-question";

import { splitRecommendedOptionLabel } from "./ask-user-question-model";

interface AskUserQuestionItemProps {
  customAnswer: string;
  onCustomAnswerChange: (customAnswer: string) => void;
  onToggleOption: (optionLabel: string) => void;
  question: UserQuestion;
  questionIndex: number;
  readOnly: boolean;
  selectedOptions: ReadonlySet<string>;
}

export function AskUserQuestionItem({
  customAnswer,
  onCustomAnswerChange,
  onToggleOption,
  question,
  questionIndex,
  readOnly,
  selectedOptions,
}: AskUserQuestionItemProps) {
  const { t } = useI18n();
  const radioGroup = useId();
  const isMultiSelect = Boolean(question.multi_select);
  const hasCustomAnswer = Boolean(customAnswer.trim());

  return (
    <fieldset
      className="ask-user-question-item min-w-0 [overflow-wrap:anywhere]"
      data-question-index={questionIndex}
      disabled={readOnly}
    >
      <legend className="mb-2 w-full px-0.5">
        <span
          className={getUiTypographyClassName({ role: "body", tone: "strong", weight: "medium" })}
        >
          {question.question}
        </span>
        {isMultiSelect ? (
          <span
            className={cn(
              "ml-1.5",
              getUiTypographyClassName({ role: "metadata", tone: "soft" }),
            )}
          >
            {t("composer.question_multi_select")}
          </span>
        ) : null}
      </legend>

      <div className="ask-user-question-options">
        {question.options.map((option, optionIndex) => {
          const isSelected = selectedOptions.has(option.label);
          const { recommended, text } = splitRecommendedOptionLabel(option.label);
          return (
            <label
              className="ask-user-question-option flex cursor-pointer items-start gap-3 px-2.5 py-2.5"
              data-read-only={readOnly}
              data-selected={isSelected}
              key={option.label}
            >
              <input
                checked={isSelected}
                className="sr-only"
                name={radioGroup}
                onChange={() => onToggleOption(option.label)}
                type={isMultiSelect ? "checkbox" : "radio"}
                value={option.label}
              />
              <span
                aria-hidden
                className={cn(
                  "ask-user-question-option-marker radius-control-xs flex h-7 w-7 shrink-0 items-center justify-center",
                  getUiTypographyClassName({ role: "metadata", weight: "medium" }),
                )}
              >
                {isMultiSelect && isSelected
                  ? <Check className="h-3.5 w-3.5" strokeWidth={2.4} />
                  : optionMarker(optionIndex)}
              </span>
              <span className="min-w-0 flex-1 pt-0.5">
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span
                    className={getUiTypographyClassName({
                      role: "control",
                      tone: "strong",
                      weight: "medium",
                    })}
                  >
                    {text}
                  </span>
                  {recommended ? (
                    <span
                      className={cn(
                        "ask-user-question-recommended radius-control-xs px-1.5",
                        getUiTypographyClassName({ role: "metadata", weight: "medium" }),
                      )}
                    >
                      {t("composer.question_recommended")}
                    </span>
                  ) : null}
                </span>
                {option.description ? (
                  <span
                    className={cn(
                      "mt-0.5 block",
                      getUiTypographyClassName({ role: "supporting", tone: "muted" }),
                    )}
                  >
                    {option.description}
                  </span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>

      <QuestionCustomAnswer
        customAnswer={customAnswer}
        hasCustomAnswer={hasCustomAnswer}
        isMultiSelect={isMultiSelect}
        onCustomAnswerChange={onCustomAnswerChange}
        readOnly={readOnly}
      />
    </fieldset>
  );
}

/** A、B、C… 与决定卡一致；超过 26 个选项时退回数字，避免出现非字母标记。 */
function optionMarker(optionIndex: number): string {
  return optionIndex < 26
    ? String.fromCharCode(65 + optionIndex)
    : String(optionIndex + 1);
}

/**
 * 自定义回答平时只是一行文字入口，点开才出现输入框；已有内容或只读回显时直接展开。
 */
function QuestionCustomAnswer({
  customAnswer,
  hasCustomAnswer,
  isMultiSelect,
  onCustomAnswerChange,
  readOnly,
}: {
  customAnswer: string;
  hasCustomAnswer: boolean;
  isMultiSelect: boolean;
  onCustomAnswerChange: (answer: string) => void;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const [opened, setOpened] = useState(false);
  const expanded = opened || hasCustomAnswer;

  if (readOnly && !hasCustomAnswer) {
    return null;
  }

  if (!expanded) {
    return (
      <UiButton
        className="ask-user-question-custom-answer-trigger mt-1 self-start"
        onClick={() => setOpened(true)}
        size="sm"
        variant="text"
      >
        {t("composer.question_custom_answer_open")}
      </UiButton>
    );
  }

  return (
    <div
      className="ask-user-question-custom-answer mt-1.5 flex items-start gap-3 px-2.5 py-2"
      data-read-only={readOnly}
      data-selected={hasCustomAnswer}
    >
      <QuestionCustomAnswerInput
        focusOnMount={opened && !hasCustomAnswer}
        customAnswer={customAnswer}
        isMultiSelect={isMultiSelect}
        onCustomAnswerChange={onCustomAnswerChange}
        readOnly={readOnly}
      />
    </div>
  );
}

function QuestionCustomAnswerInput({
  focusOnMount,
  customAnswer,
  isMultiSelect,
  onCustomAnswerChange,
  readOnly,
}: {
  focusOnMount: boolean;
  customAnswer: string;
  isMultiSelect: boolean;
  onCustomAnswerChange: (answer: string) => void;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const customAnswerRef = useRef<HTMLTextAreaElement>(null);
  useTextareaHeight(customAnswerRef, customAnswer, { minHeight: 24, maxHeight: 96 });
  useEffect(() => {
    if (focusOnMount) {
      customAnswerRef.current?.focus();
    }
    // 只在用户点开入口的那次挂载聚焦，输入过程中不抢焦点。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <textarea
      ref={customAnswerRef}
      aria-label={t("composer.question_custom_answer_label")}
      className={cn(
        "min-h-6 max-h-24 min-w-0 flex-1 resize-none border-0 bg-transparent p-0 outline-none shadow-none ring-0 placeholder:text-(--text-soft) focus:border-0 focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0",
        getUiTypographyClassName({ role: "body", tone: "strong" }),
      )}
      disabled={readOnly}
      onChange={(event) => onCustomAnswerChange(event.target.value)}
      placeholder={t(
        isMultiSelect
          ? "composer.question_custom_answer_multi_placeholder"
          : "composer.question_custom_answer_single_placeholder",
      )}
      rows={1}
      value={customAnswer}
    />
  );
}
