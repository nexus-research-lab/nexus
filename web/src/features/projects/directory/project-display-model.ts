/**
 * INPUT: 权威 Project、失败值与当前操作的兜底文案键。
 * OUTPUT: 项目状态徽标、线程状态徽标、工作目录名、附加文件体积、目录筛选与 `project.*` / `workspace.*` 错误到文案键的纯投影。
 * POS: 项目前端唯一的展示派生层；视图不得维护平行的状态或错误映射。
 */
import { projectMutationFailure } from "@/lib/error-message";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { Project, ProjectThreadStatus } from "@/types/project/project";

export interface ProjectStateBadge {
  labelKey: TranslationKey;
  tone: "danger" | "default" | "warning";
}

/** 目录失效优先于生命周期：失效时任何 run 都启动不了，必须先重新指定目录。 */
export function getProjectStateBadge(project: Project): ProjectStateBadge | null {
  if (project.work_dir_state === "missing") {
    return { labelKey: "project.state_work_dir_missing", tone: "danger" };
  }
  if (project.status === "paused") {
    return { labelKey: "project.state_paused", tone: "warning" };
  }
  if (project.status === "archived") {
    return { labelKey: "project.state_archived", tone: "default" };
  }
  return null;
}

export interface ProjectThreadStatusBadge {
  labelKey: TranslationKey;
  tone: "danger" | "default" | "idle" | "running" | "success" | "warning";
}

// 线程状态到徽标的完整映射：等用户最醒目，在跑用运行色，有结果用成功色，其余中性。
const THREAD_STATUS_BADGES: Record<ProjectThreadStatus, ProjectThreadStatusBadge> = {
  done: { labelKey: "project.thread_status_done", tone: "default" },
  idle: { labelKey: "project.thread_status_idle", tone: "idle" },
  queued: { labelKey: "project.thread_status_queued", tone: "idle" },
  ready: { labelKey: "project.thread_status_ready", tone: "success" },
  stopped: { labelKey: "project.thread_status_stopped", tone: "default" },
  waiting_on_you: { labelKey: "project.thread_status_waiting_on_you", tone: "warning" },
  working: { labelKey: "project.thread_status_working", tone: "running" },
};

export function getProjectThreadStatusBadge(status: ProjectThreadStatus): ProjectThreadStatusBadge {
  return THREAD_STATUS_BADGES[status] ?? THREAD_STATUS_BADGES.idle;
}

/** 线程还在推进（排队、在跑或等用户）时，列表需要更勤地刷新。 */
export function isProjectThreadActive(status: ProjectThreadStatus): boolean {
  return status === "queued" || status === "working" || status === "waiting_on_you";
}

export function filterProjects(
  projects: readonly Project[],
  { includeArchived, query }: { includeArchived: boolean; query: string },
): Project[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  return projects.filter((project) => (
    (includeArchived || project.status !== "archived")
    && (!normalizedQuery
      || project.name.toLocaleLowerCase().includes(normalizedQuery)
      || project.work_dir.toLocaleLowerCase().includes(normalizedQuery))
  ));
}

/** 取路径最后一段作为默认项目名；兼容 Windows 分隔符与末尾分隔符。 */
export function getWorkDirBaseName(workDir: string): string {
  const segments = workDir.trim().split(/[\\/]+/).filter(Boolean);
  return segments.at(-1) ?? "";
}

const PROJECT_ERROR_KEYS: Record<string, TranslationKey> = {
  "project.context_item_too_large": "project.error_context_item_too_large",
  "project.invalid_input": "project.error_invalid_input",
  "project.not_active": "project.error_not_active",
  "project.not_found": "project.error_not_found",
  "project.revision_conflict": "project.error_revision_conflict",
  "project.work_dir_exists": "project.error_work_dir_exists",
  "project.work_dir_missing": "project.error_work_dir_missing",
  "project.work_dir_not_found": "project.error_work_dir_not_found",
  "project.work_dir_out_of_scope": "project.error_work_dir_out_of_scope",
  "project.work_dir_required": "project.error_work_dir_required",
  "project.work_dir_taken": "project.error_work_dir_taken",
  "workspace.file_too_large": "project.error_file_too_large",
};

/** 已知 code 返回对应文案键，其他失败落到当前操作的兜底键。 */
export function getProjectErrorKey(error: unknown, fallback: TranslationKey): TranslationKey {
  const { code } = projectMutationFailure(error, "");
  return (code && PROJECT_ERROR_KEYS[code]) || fallback;
}

/** 这些错误说明所选目录本身不可用，表单把提示放在目录字段上。 */
export function isProjectWorkDirErrorKey(key: TranslationKey): boolean {
  return key.startsWith("project.error_work_dir_");
}

/** 附加文件体积：小于 1 MB 用 KB，其余用 MB，保留一位小数。 */
export function formatProjectFileSize(bytes: number, intlLocale: string): string {
  const megabytes = bytes / (1024 * 1024);
  const [value, unit] = megabytes >= 1 ? [megabytes, "megabyte"] : [Math.max(bytes / 1024, 0.1), "kilobyte"];
  return new Intl.NumberFormat(intlLocale, { maximumFractionDigits: 1, style: "unit", unit }).format(value);
}
