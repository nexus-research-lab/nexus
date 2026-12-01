/**
 * INPUT: 结构化问题草稿、交互状态与提交/拒绝动作。
 * OUTPUT: 紧凑问答卡：顶行是请求方头像与当前问题，右侧「← n/N →」翻页、折叠与跳过；多题一次只显示一题；底行左侧自定义回答入口、右侧下一题/提交。
 * POS: AskUserQuestion 的纯视图编排入口；当前题号与折叠是纯展示状态，提交冻结答案，决定动作显式消费领域命中区配方。
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  MessageSquare,
  X,
  type LucideIcon,
} from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { CONVERSATION_DECISION_ACTION_CLASS_NAME } from "../../../conversation-panel-styles";
import { UiButton, UiIconButton } from "@/shared/ui/button/button";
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
  /** 顶行最左侧的请求方身份（头像）。 */
  header?: ReactNode;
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
  header,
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
  const titleId = useId();
  const [collapsed, setCollapsed] = useState(false);
  // 自定义回答入口按题记住是否点开过；换题回来仍保持展开。
  const [openedCustomAnswers, setOpenedCustomAnswers] = useState<ReadonlySet<number>>(() => new Set());
  const answerReadOnly = readOnly || isSubmitting;
  const currentIndex = pager.index;
  const currentQuestion = questions[currentIndex];
  const currentAnswer = draft[currentIndex];
  const currentAnswered = isQuestionAnswered(currentAnswer);
  const customAnswerOpened = openedCustomAnswers.has(currentIndex);
  const showCustomAnswerTrigger = !answerReadOnly
    && !customAnswerOpened
    && !currentAnswer?.customAnswer.trim();

  const toggleOption = (questionIndex: number, optionLabel: string) => {
    onToggleOption(questionIndex, optionLabel);
    // 单选题选完自动进入下一题；多选题和最后一题停在原地等用户确认。
    if (!questions[questionIndex]?.multi_select) {
      pager.advanceAfterPick(questionIndex);
    }
  };

  if (!expanded) {
    return (
      <div aria-busy={isSubmitting} className="ask-user-question min-w-0">
        <QuestionResolution answerSummary={answerSummary} status={status} />
      </div>
    );
  }

  return (
    <div
      aria-busy={isSubmitting}
      className="ask-user-question min-w-0"
      // 折叠时 Composer 的高度保护按这个标记释放高水位，让卡片真正收成一行。
      data-composer-interaction-collapsed={collapsed}
    >
      <QuestionTitleRow
        collapsed={collapsed}
        currentIndex={currentIndex}
        header={header}
        isSubmitting={isSubmitting}
        onDeny={onDeny}
        onGoTo={pager.goTo}
        onToggleCollapsed={() => setCollapsed((current) => !current)}
        question={currentQuestion}
        readOnly={readOnly}
        titleId={titleId}
        total={questions.length}
      />
      {collapsed ? null : (
        <>
          <QuestionPage
            customAnswerOpened={customAnswerOpened}
            draft={draft}
            index={currentIndex}
            labelledBy={titleId}
            onToggleOption={toggleOption}
            onUpdateCustomAnswer={onUpdateCustomAnswer}
            questions={questions}
            readOnly={answerReadOnly}
          />
          <QuestionDecisionRow
            currentAnswered={currentAnswered}
            draftComplete={draftComplete}
            isLastQuestion={currentIndex >= questions.length - 1}
            isSubmitting={isSubmitting}
            onNext={() => pager.goTo(currentIndex + 1)}
            onOpenCustomAnswer={showCustomAnswerTrigger
              ? () => setOpenedCustomAnswers((current) => new Set(current).add(currentIndex))
              : undefined}
            onSubmit={onSubmit}
            readOnly={readOnly}
            submitEnabled={submitEnabled}
          />
        </>
      )}
    </div>
  );
}

/**
 * 顶行：请求方头像 + 当前问题（折叠时单行截断）；右侧多题翻页「← n/N →」、折叠和跳过。
 * 问题文字同时是选项组的可访问名称，不再在选项上方重复一行 legend。
 */
function QuestionTitleRow({
  collapsed,
  currentIndex,
  header,
  isSubmitting,
  onDeny,
  onGoTo,
  onToggleCollapsed,
  question,
  readOnly,
  titleId,
  total,
}: {
  collapsed: boolean;
  currentIndex: number;
  header?: ReactNode;
  isSubmitting: boolean;
  onDeny?: () => void;
  onGoTo: (index: number) => void;
  onToggleCollapsed: () => void;
  question?: UserQuestion;
  readOnly: boolean;
  titleId: string;
  total: number;
}) {
  const { t } = useI18n();
  return (
    <div className="flex min-w-0 items-start gap-2">
      {header ? <div className="flex h-7 shrink-0 items-center">{header}</div> : null}
      <div
        className={cn(
          "min-w-0 flex-1 py-1",
          collapsed && "truncate",
          getUiTypographyClassName({ role: "body", tone: "strong", weight: "medium" }),
        )}
        id={titleId}
      >
        {question?.question}
        {question?.multi_select ? (
          <span
            className={cn(
              "ml-1.5",
              getUiTypographyClassName({ role: "metadata", tone: "soft", weight: "regular" }),
            )}
          >
            {t("composer.question_multi_select")}
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {total > 1 ? (
          <nav
            aria-label={t("composer.question_steps_label")}
            className="ask-user-question-pager mr-1 flex items-center"
          >
            <UiIconButton
              aria-label={t("composer.question_page_previous")}
              disabled={isSubmitting || currentIndex <= 0}
              onClick={(event) => {
                event.stopPropagation();
                onGoTo(currentIndex - 1);
              }}
              size="sm"
              tooltip={null}
              variant="ghost"
            >
              <ArrowLeft aria-hidden className="h-4 w-4" />
            </UiIconButton>
            <span
              aria-current="step"
              className={cn(
                "min-w-8 text-center tabular-nums",
                getUiTypographyClassName({ role: "control", tone: "strong", weight: "medium" }),
              )}
            >
              {currentIndex + 1}/{total}
            </span>
            <UiIconButton
              aria-label={t("composer.question_page_next")}
              disabled={isSubmitting || currentIndex >= total - 1}
              onClick={(event) => {
                event.stopPropagation();
                onGoTo(currentIndex + 1);
              }}
              size="sm"
              tooltip={null}
              variant="ghost"
            >
              <ArrowRight aria-hidden className="h-4 w-4" />
            </UiIconButton>
          </nav>
        ) : null}
        <UiIconButton
          aria-label={t(collapsed ? "composer.question_expand" : "composer.question_collapse")}
          disabled={isSubmitting}
          onClick={(event) => {
            event.stopPropagation();
            onToggleCollapsed();
          }}
          size="sm"
          variant="ghost"
        >
          {collapsed
            ? <ChevronUp aria-hidden className="h-4 w-4" />
            : <ChevronDown aria-hidden className="h-4 w-4" />}
        </UiIconButton>
        {onDeny ? (
          <UiIconButton
            aria-label={t("composer.question_dismiss")}
            disabled={readOnly || isSubmitting}
            onClick={(event) => {
              event.stopPropagation();
              onDeny();
            }}
            size="sm"
            variant="ghost"
          >
            <X aria-hidden className="h-4 w-4" />
          </UiIconButton>
        ) : null}
      </div>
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

const EMPTY_SELECTION = new Set<string>();
const EMPTY_ANSWER = {
  customAnswer: "",
  selectedOptions: EMPTY_SELECTION,
};

function QuestionPage({
  customAnswerOpened,
  draft,
  index,
  labelledBy,
  onToggleOption,
  onUpdateCustomAnswer,
  questions,
  readOnly,
}: {
  customAnswerOpened: boolean;
  draft: QuestionDraft;
  index: number;
  labelledBy: string;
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
      customAnswerOpened={customAnswerOpened}
      // 换题时重建，让「其他…」入口按新题的草稿重新决定是否展开。
      key={index}
      labelledBy={labelledBy}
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
  currentAnswered: boolean;
  draftComplete: boolean;
  isLastQuestion: boolean;
  isSubmitting: boolean;
  onNext: () => void;
  onOpenCustomAnswer?: () => void;
  onSubmit: () => void;
  readOnly: boolean;
  submitEnabled: boolean;
}

/** 底行只留自定义回答入口与一个前进动作；上一题与跳过已在顶行。 */
function QuestionDecisionRow({
  currentAnswered,
  draftComplete,
  isLastQuestion,
  isSubmitting,
  onNext,
  onOpenCustomAnswer,
  onSubmit,
  readOnly,
  submitEnabled,
}: QuestionDecisionRowProps) {
  const { t } = useI18n();

  return (
    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0 flex-1">
        {onOpenCustomAnswer ? (
          <UiButton
            className="ask-user-question-custom-answer-trigger"
            onClick={(event) => {
              event.stopPropagation();
              onOpenCustomAnswer();
            }}
            size="sm"
            variant="text"
          >
            {t("composer.question_custom_answer_open")}
          </UiButton>
        ) : null}
      </div>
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
  );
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
