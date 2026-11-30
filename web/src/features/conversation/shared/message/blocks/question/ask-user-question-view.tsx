/**
 * INPUT: 结构化问题草稿、交互状态与提交/拒绝动作。
 * OUTPUT: 与 Composer 权限确认同层级的单面板问答视图；多题时一次只显示一题，步骤条切换。
 * POS: AskUserQuestion 的纯视图编排入口；当前题号是纯展示状态，提交冻结答案，决定动作显式消费领域命中区配方。
 */
import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Loader2,
  MessageSquare,
  type LucideIcon,
} from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { CONVERSATION_DECISION_ACTION_CLASS_NAME } from "../../../conversation-panel-styles";
import { UiButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { UserQuestion } from "@/types/conversation/interaction/ask-user-question";

import { AskUserQuestionItem } from "./ask-user-question-item";
import {
  isQuestionAnswered,
  type QuestionDraft,
  type QuestionInteractionStatus,
} from "./ask-user-question-model";

import "./ask-user-question.css";

interface AskUserQuestionViewProps {
  answerSummary: string;
  draft: QuestionDraft;
  draftComplete: boolean;
  expanded: boolean;
  isReady: boolean;
  isSubmitting: boolean;
  onDeny?: () => void;
  onSubmit: () => void;
  onToggleOption: (questionIndex: number, optionLabel: string) => void;
  onUpdateCustomAnswer: (questionIndex: number, customAnswer: string) => void;
  questions: UserQuestion[];
  readOnly: boolean;
  status: QuestionInteractionStatus;
  submitEnabled: boolean;
}

export function AskUserQuestionView({
  answerSummary,
  draft,
  draftComplete,
  expanded,
  isReady,
  isSubmitting,
  onDeny,
  onSubmit,
  onToggleOption,
  onUpdateCustomAnswer,
  questions,
  readOnly,
  status,
  submitEnabled,
}: AskUserQuestionViewProps) {
  const pager = useQuestionPager(questions.length);
  const answerReadOnly = readOnly || isSubmitting;
  const currentIndex = pager.index;
  const currentAnswered = isQuestionAnswered(draft[currentIndex]);

  const toggleOption = (questionIndex: number, optionLabel: string) => {
    onToggleOption(questionIndex, optionLabel);
    // 单选题选完自动进入下一题；多选题和最后一题停在原地等用户确认。
    if (!questions[questionIndex]?.multi_select) {
      pager.advanceAfterPick(questionIndex);
    }
  };

  return (
    <div
      aria-busy={isSubmitting}
      className="ask-user-question min-w-0"
    >
      {expanded ? (
        <>
          {questions.length > 1 ? (
            <QuestionStepper
              currentIndex={currentIndex}
              draft={draft}
              onSelect={pager.goTo}
              questions={questions}
            />
          ) : null}
          <QuestionPage
            draft={draft}
            index={currentIndex}
            onToggleOption={toggleOption}
            onUpdateCustomAnswer={onUpdateCustomAnswer}
            questions={questions}
            readOnly={answerReadOnly}
          />
          <QuestionDecisionRow
            canGoBack={currentIndex > 0}
            currentAnswered={currentAnswered}
            draftComplete={draftComplete}
            isLastQuestion={currentIndex >= questions.length - 1}
            isReady={isReady}
            isSubmitting={isSubmitting}
            onBack={() => pager.goTo(currentIndex - 1)}
            onDeny={onDeny}
            onNext={() => pager.goTo(currentIndex + 1)}
            onSubmit={onSubmit}
            readOnly={readOnly}
            submitEnabled={submitEnabled}
          />
        </>
      ) : (
        <QuestionResolution
          answerSummary={answerSummary}
          status={status}
        />
      )}
    </div>
  );
}

const AUTO_ADVANCE_DELAY_MS = 160;

/** 当前题号只是展示状态：题数变化时收回到合法范围，自动前进留出一拍让用户看到选中反馈。 */
function useQuestionPager(questionCount: number) {
  const [rawIndex, setRawIndex] = useState(0);
  const advanceTimer = useRef<number | null>(null);
  const lastIndex = Math.max(0, questionCount - 1);
  const index = Math.min(rawIndex, lastIndex);

  const clearAdvance = () => {
    if (advanceTimer.current !== null) {
      window.clearTimeout(advanceTimer.current);
      advanceTimer.current = null;
    }
  };

  useEffect(() => clearAdvance, []);

  const goTo = (nextIndex: number) => {
    clearAdvance();
    setRawIndex(Math.min(Math.max(nextIndex, 0), lastIndex));
  };

  const advanceAfterPick = (pickedIndex: number) => {
    if (pickedIndex >= lastIndex) {
      return;
    }
    clearAdvance();
    advanceTimer.current = window.setTimeout(() => {
      advanceTimer.current = null;
      setRawIndex((current) => (current === pickedIndex ? pickedIndex + 1 : current));
    }, AUTO_ADVANCE_DELAY_MS);
  };

  return { advanceAfterPick, goTo, index };
}

function QuestionStepper({
  currentIndex,
  draft,
  onSelect,
  questions,
}: {
  currentIndex: number;
  draft: QuestionDraft;
  onSelect: (index: number) => void;
  questions: UserQuestion[];
}) {
  const { t } = useI18n();
  return (
    <nav
      aria-label={t("composer.question_steps_label")}
      className="ask-user-question-stepper mb-3 flex min-w-0 flex-wrap items-center gap-1"
    >
      {questions.map((question, index) => {
        const isCurrent = index === currentIndex;
        const answered = isQuestionAnswered(draft[index]);
        return (
          <button
            aria-current={isCurrent ? "step" : undefined}
            className={cn(
              "ask-user-question-step radius-control-xs flex min-w-0 max-w-full items-center gap-1.5 px-2 py-1",
              getUiTypographyClassName({
                role: "metadata",
                tone: isCurrent ? "strong" : "muted",
                weight: "medium",
              }),
            )}
            data-answered={answered}
            data-current={isCurrent}
            key={index}
            onClick={() => onSelect(index)}
            type="button"
          >
            {answered && !isCurrent ? (
              <Check aria-hidden className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <span aria-hidden className="tabular-nums">{index + 1}</span>
            )}
            <span className="truncate">
              {question.header || t("composer.question_step_fallback", { index: String(index + 1) })}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

const EMPTY_SELECTION = new Set<string>();
const EMPTY_ANSWER = {
  customAnswer: "",
  selectedOptions: EMPTY_SELECTION,
};

function QuestionPage({
  draft,
  index,
  onToggleOption,
  onUpdateCustomAnswer,
  questions,
  readOnly,
}: {
  draft: QuestionDraft;
  index: number;
  onToggleOption: (questionIndex: number, optionLabel: string) => void;
  onUpdateCustomAnswer: (questionIndex: number, customAnswer: string) => void;
  questions: UserQuestion[];
  readOnly: boolean;
}) {
  const question = questions[index];
  if (!question) {
    return null;
  }
  const answer = draft[index] ?? EMPTY_ANSWER;
  return (
    <AskUserQuestionItem
      customAnswer={answer.customAnswer}
      // 换题时重建，让「其他…」入口按新题的草稿重新决定是否展开。
      key={index}
      onCustomAnswerChange={(customAnswer) =>
        onUpdateCustomAnswer(index, customAnswer)}
      onToggleOption={(optionLabel) => onToggleOption(index, optionLabel)}
      question={question}
      questionIndex={index}
      readOnly={readOnly}
      selectedOptions={answer.selectedOptions}
    />
  );
}

interface QuestionDecisionRowProps {
  canGoBack: boolean;
  currentAnswered: boolean;
  draftComplete: boolean;
  isLastQuestion: boolean;
  isReady: boolean;
  isSubmitting: boolean;
  onBack: () => void;
  onDeny?: () => void;
  onNext: () => void;
  onSubmit: () => void;
  readOnly: boolean;
  submitEnabled: boolean;
}

function QuestionDecisionRow({
  canGoBack,
  currentAnswered,
  draftComplete,
  isLastQuestion,
  isReady,
  isSubmitting,
  onBack,
  onDeny,
  onNext,
  onSubmit,
  readOnly,
  submitEnabled,
}: QuestionDecisionRowProps) {
  const { t } = useI18n();
  const hint = resolveSubmitHint({
    draftComplete,
    isReady,
    isSubmitting,
    readOnly,
    t,
  });

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5">
      <span
        className={cn(
          "min-w-0 flex-1",
          getUiTypographyClassName({ role: "metadata", tone: "soft" }),
        )}
      >
        {hint}
      </span>
      <div className="flex shrink-0 items-center gap-2">
        {onDeny ? (
          <UiButton
            className={CONVERSATION_DECISION_ACTION_CLASS_NAME}
            disabled={readOnly || isSubmitting}
            onClick={(event) => {
              event.stopPropagation();
              onDeny();
            }}
            size="sm"
            variant="surface"
          >
            {t("composer.permission_deny")}
          </UiButton>
        ) : null}
        {canGoBack ? (
          <UiButton
            className={CONVERSATION_DECISION_ACTION_CLASS_NAME}
            disabled={isSubmitting}
            onClick={(event) => {
              event.stopPropagation();
              onBack();
            }}
            size="sm"
            variant="ghost"
          >
            {t("composer.question_previous")}
          </UiButton>
        ) : null}
        {/* 最后一题，或回到前面改答案时已经全部答完，都直接给提交。 */}
        {isLastQuestion || draftComplete ? (
          <UiButton
            className={CONVERSATION_DECISION_ACTION_CLASS_NAME}
            disabled={!submitEnabled}
            onClick={(event) => {
              event.stopPropagation();
              onSubmit();
            }}
            size="sm"
            tone="primary"
            variant="solid"
          >
            {isSubmitting ? (
              <Loader2
                aria-hidden
                className={getUiSpinnerClassName({ size: "md" })}
              />
            ) : null}
            {t("composer.question_submit")}
          </UiButton>
        ) : (
          <UiButton
            className={CONVERSATION_DECISION_ACTION_CLASS_NAME}
            disabled={readOnly || isSubmitting || !currentAnswered}
            onClick={(event) => {
              event.stopPropagation();
              onNext();
            }}
            size="sm"
            tone="primary"
            variant="solid"
          >
            {t("composer.question_next")}
          </UiButton>
        )}
      </div>
    </div>
  );
}

type Translate = ReturnType<typeof useI18n>["t"];

function resolveSubmitHint({
  draftComplete,
  isReady,
  isSubmitting,
  readOnly,
  t,
}: Pick<QuestionDecisionRowProps, "draftComplete" | "isReady" | "isSubmitting" | "readOnly"> & {
  t: Translate;
}): string {
  const candidates = [
    {
      active: isSubmitting,
      label: t("composer.question_hint_submitting"),
    },
    {
      active: readOnly,
      label: t("composer.question_hint_read_only"),
    },
    {
      active: !isReady,
      label: t("composer.question_hint_waiting"),
    },
    {
      active: draftComplete,
      label: t("composer.question_hint_complete"),
    },
  ];
  return candidates.find((candidate) => candidate.active)?.label
    ?? t("composer.question_hint_required");
}

interface QuestionResolutionPresentation {
  Icon: LucideIcon;
  labelKey:
    | "composer.question_status_active"
    | "composer.question_status_failed"
    | "composer.question_status_observer"
    | "composer.question_status_submitted";
  toneClassName: string;
}

const QUESTION_RESOLUTION_PRESENTATIONS: Record<
  QuestionInteractionStatus,
  QuestionResolutionPresentation
> = {
  active: {
    Icon: MessageSquare,
    labelKey: "composer.question_status_active",
    toneClassName: "text-(--text-muted)",
  },
  failed: {
    Icon: AlertCircle,
    labelKey: "composer.question_status_failed",
    toneClassName: "text-(--warning)",
  },
  observer: {
    Icon: MessageSquare,
    labelKey: "composer.question_status_observer",
    toneClassName: "text-(--text-muted)",
  },
  submitted: {
    Icon: CheckCircle2,
    labelKey: "composer.question_status_submitted",
    toneClassName: "text-(--success)",
  },
};

function QuestionResolution({
  answerSummary,
  status,
}: {
  answerSummary: string;
  status: QuestionInteractionStatus;
}) {
  const { t } = useI18n();
  const presentation = QUESTION_RESOLUTION_PRESENTATIONS[status];
  const { Icon } = presentation;
  return (
    <div className="flex min-w-0 items-center gap-2 py-1">
      <Icon
        aria-hidden
        className={cn("h-4 w-4 shrink-0", presentation.toneClassName)}
      />
      <span
        className={cn(
          "shrink-0",
          getUiTypographyClassName({ role: "caption", tone: "default", weight: "medium" }),
        )}
      >
        {t(presentation.labelKey)}
      </span>
      {answerSummary ? (
        <span
          className={cn(
            "min-w-0 [overflow-wrap:anywhere]",
            getUiTypographyClassName({ role: "caption", tone: "muted" }),
          )}
        >
          {answerSummary}
        </span>
      ) : null}
    </div>
  );
}
