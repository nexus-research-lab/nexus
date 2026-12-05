/**
 * INPUT: 本轮投影出的计划步骤（TodoWrite / Task 列表工具）。
 * OUTPUT: 对话里原位显示、随进度更新的只读清单；做完的划掉，进行中的转圈，未开始的虚线圈。
 * POS: Assistant 正文里的计划展示面；不在输入框上方浮卡，也不提供操作。
 */
import { CircleCheck, CircleDashed, LoaderCircle } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import type { TodoItem } from "@/types/conversation/conversation";

export function AssistantPlanChecklist({ todos }: { todos: readonly TodoItem[] }) {
  const { t } = useI18n();
  if (todos.length === 0) {
    return null;
  }
  return (
    // 与消息里的代码块、图表同一档内容圆角（10px）；步骤圆圈到四边、圆圈之间都留 10px。
    <ol
      aria-label={t("message.plan_checklist")}
      className="my-2 flex flex-col gap-1.5 rounded-(--content-radius-surface) bg-(--surface-muted-background) px-2.5 py-2 text-sm leading-5"
      data-assistant-plan-checklist
    >
      {todos.map((todo, index) => (
        <li
          className="flex min-w-0 items-start gap-2.5"
          data-plan-step-status={todo.status}
          key={`${index}:${todo.content}`}
        >
          <PlanStepIcon status={todo.status} />
          <span className="sr-only">{t(PLAN_STEP_STATUS_LABEL[todo.status])}: </span>
          <span
            className={cn(
              "min-w-0 break-words [overflow-wrap:anywhere]",
              todo.status === "completed" ? "text-(--text-soft) line-through" : "text-(--text-default)",
            )}
          >
            {todo.status === "in_progress" ? todo.active_form || todo.content : todo.content}
          </span>
        </li>
      ))}
    </ol>
  );
}

const PLAN_STEP_STATUS_LABEL = {
  completed: "team.node_job_completed",
  in_progress: "tasks.status_in_progress",
  pending: "capability.pairing_status_pending",
} as const satisfies Record<TodoItem["status"], string>;

function PlanStepIcon({ status }: { status: TodoItem["status"] }) {
  const className = "mt-0.5 h-4 w-4 shrink-0";
  if (status === "completed") {
    return <CircleCheck aria-hidden="true" className={cn(className, "text-(--icon-muted)")} />;
  }
  if (status === "in_progress") {
    return <LoaderCircle aria-hidden="true" className={cn(className, "text-(--icon-muted) motion-safe:animate-spin")} />;
  }
  return <CircleDashed aria-hidden="true" className={cn(className, "text-(--icon-muted)")} />;
}
