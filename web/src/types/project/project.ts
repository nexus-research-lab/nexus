/**
 * INPUT: 后端 `internal/protocol/project.go` 的 Project HTTP 视图。
 * OUTPUT: 项目、附加文件与服务端候选工作目录的线格式类型。
 * POS: Project 跨层协议声明；状态投影与文案归 `features/projects/`。
 */

export type ProjectStatus = "active" | "paused" | "archived";

export type ProjectWorkDirState = "ok" | "missing";

/** 项目指令长度上限（字符），与后端 `ProjectInstructionsMaxRunes` 一致。 */
export const PROJECT_INSTRUCTIONS_MAX_LENGTH = 16000;

export interface ProjectSettings {
  coordinator_model?: string;
  thread_executor_agent_id?: string;
  thread_model?: string;
  thread_effort?: string;
  thread_max_concurrency?: number;
}

export interface Project {
  project_id: string;
  name: string;
  work_dir: string;
  work_dir_state: ProjectWorkDirState;
  goal: string;
  instructions: string;
  status: ProjectStatus;
  settings: ProjectSettings;
  /** 协调者对话的 session key；主智能体不可用时缺省。 */
  coordinator_session_key?: string;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface ProjectContextItem {
  item_id: string;
  label: string;
  size: number;
  created_at: string;
}

export interface ProjectWorkDirCandidate {
  name: string;
  work_dir: string;
  in_use: boolean;
}

export interface ProjectCreateInput {
  work_dir: string;
  name: string;
  goal: string;
  instructions: string;
}

/** PATCH 只带要改的字段；revision 必须等于读取时的版本。 */
export interface ProjectUpdateInput {
  revision: number;
  work_dir?: string;
  name?: string;
  goal?: string;
  instructions?: string;
  status?: ProjectStatus;
}
