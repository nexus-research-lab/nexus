/**
 * 定时任务审批决策结果契约：组合审批请求、任务与运行快照。
 * 单独成文件，使 `task.ts -> permission.ts` 保持单向，不形成类型环。
 */

import type { AutomationPermissionRequest } from "./permission";
import type { ApiScheduledTaskRun, ScheduledTaskRunItem } from "./run";
import type { ApiScheduledTask, ScheduledTaskItem } from "./task";

export interface ApiAutomationPermissionDecisionResult {
  request?: AutomationPermissionRequest | null;
  task: ApiScheduledTask;
  run?: ApiScheduledTaskRun | null;
  resume_started: boolean;
}

export interface AutomationPermissionDecisionResult
  extends Omit<ApiAutomationPermissionDecisionResult, "task" | "run"> {
  task: ScheduledTaskItem;
  run?: ScheduledTaskRunItem | null;
}
