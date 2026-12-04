/**
 * INPUT: 后端 `protocol.ThreadView` 的 JSON 形状与线程作用域。
 * OUTPUT: 主窗口与项目共用的常驻线程（后台任务）协议类型。
 * POS: 线程跨层协议；状态推导、分组与文案归 features/conversation/shared/resident-threads。
 */

/** 线程归属：主窗口（main）或某个项目协调者（project）。 */
export type ThreadScope =
  | { kind: "main" }
  | { kind: "project"; projectId: string };

/** 线程界面状态：生命周期叠加运行时事实，由后端推导。 */
export type ThreadStatus =
  | "queued"
  | "working"
  | "waiting_on_you"
  | "ready"
  | "idle"
  | "done"
  | "stopped";

export interface ThreadView {
  thread_id: string;
  title: string;
  status: ThreadStatus;
  created_by: "coordinator" | "user";
  /** 线程对话的 session key；主智能体不可用时缺省。 */
  session_key?: string;
  /** 线程最近一轮给用户看的回复。 */
  last_reply?: string;
  created_at: string;
  updated_at: string;
}

/** 收尾结局：done 表示办完，stopped 同时中断线程正在做的事。 */
export type ThreadOutcome = "done" | "stopped";

/** 用户在任务面板直接开的主窗口任务；不写标题时服务端取任务第一行。 */
export interface MainThreadStartInput {
  title?: string;
  task: string;
}
