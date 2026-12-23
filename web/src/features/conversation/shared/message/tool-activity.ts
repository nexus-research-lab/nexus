/**
 * INPUT: Tool 名称与动态输入参数。
 * OUTPUT: 用户可读的工具标题（Nexus 内建工具与命令各 domain 都有本地化标题，未登记的 MCP 工具也不露出 `mcp__*` 原名）、
 *         完整输入摘要、折叠态紧凑摘要，以及主窗口要隐藏的宿主管道工具判定。
 * POS: 工具执行块、过程摘要和 Composer 权限面的文本投影真相源。
 */
import type { TranslationKey } from "@/shared/i18n/messages";

const TOOL_TITLE_MAP: Record<string, string> = {
  Bash: "执行命令",
  Read: "读取内容",
  Write: "写入内容",
  Edit: "修改内容",
  MultiEdit: "批量修改",
  Grep: "查找内容",
  Glob: "浏览文件",
  LS: "查看目录",
  TodoWrite: "更新计划",
  AskUserQuestion: "等待你的确认",
  WebSearch: "网络搜索",
  WebFetch: "抓取网页",
  Skill: "调用技能",
  Task: "委派任务",
  goal_contract: "读取 Goal 命令契约",
  execution_contract: "读取工作图命令契约",
  automation_contract: "读取自动化命令契约",
  automation_inspect: "查询自动化",
  automation_plan: "规划自动化",
  automation_apply: "应用自动化",
  get_execution: "读取工作图",
  prepare_plan_execution: "封存计划提案",
  plan_execution: "提交计划提案",
  abandon_execution: "终止当前执行",
  assign_work: "指派工作项",
  submit_work: "提交交付物",
  review_work: "验收工作项",
  block_work: "标记工作阻塞",
  resume_work: "恢复工作项",
  take_over_work: "接管工作项",
  audit_execution_alignment: "审计执行对齐",
  promote_execution_to_goal: "升级为 Goal",
  distill_workgraph: "保存工作图草图",
  distill_workgraph_workflow: "保存工作图草图",
  get_goal: "读取 Goal",
  create_goal: "创建 Goal",
  retarget_goal: "调整 Goal 目标",
  audit_objective_alignment: "审计 Goal 对齐",
  update_goal: "更新 Goal 状态",
  computer_contract: "读取电脑操控契约",
  get_computer: "读取电脑操控状态",
  list_applications: "列出应用",
  select_target: "选择应用",
  list_windows: "列出窗口",
  observe: "观察窗口",
  point_to: "标出位置",
  annotate: "标注屏幕",
  perform_action: "操作电脑",
  act: "操作电脑",
  verify_state: "验证状态",
  close_target: "关闭目标",
};

const TOOL_TITLE_KEY_MAP: Readonly<Record<string, TranslationKey>> = {
  AskUserQuestion: "message.tool_ask_user_question",
  Bash: "message.tool_bash",
  Edit: "message.tool_edit",
  Glob: "message.tool_glob",
  Grep: "message.tool_grep",
  LS: "message.tool_ls",
  MultiEdit: "message.tool_multi_edit",
  Read: "message.tool_read",
  Skill: "message.tool_skill",
  Task: "message.tool_task",
  TodoWrite: "message.tool_todo_write",
  WebFetch: "message.tool_web_fetch",
  WebSearch: "message.tool_web_search",
  Write: "message.tool_write",
  get_execution: "message.tool_execution_get",
  prepare_plan_execution: "message.tool_execution_prepare_plan",
  plan_execution: "message.tool_execution_commit_plan",
  abandon_execution: "message.tool_execution_abandon",
  assign_work: "message.tool_execution_assign_work",
  submit_work: "message.tool_execution_submit_work",
  review_work: "message.tool_execution_review_work",
  block_work: "message.tool_execution_block_work",
  resume_work: "message.tool_execution_resume_work",
  take_over_work: "message.tool_execution_take_over_work",
  audit_execution_alignment: "message.tool_execution_audit_alignment",
  promote_execution_to_goal: "message.tool_execution_promote_to_goal",
  distill_workgraph: "message.tool_execution_distill_workflow",
  distill_workgraph_workflow: "message.tool_execution_distill_workflow",
  get_goal: "message.tool_goal_get",
  create_goal: "message.tool_goal_create",
  retarget_goal: "message.tool_goal_retarget",
  audit_objective_alignment: "message.tool_goal_audit_alignment",
  update_goal: "message.tool_goal_update",
  get_computer: "message.tool_computer_get",
  computer_contract: "message.tool_computer_contract",
  list_applications: "message.tool_computer_list_applications",
  select_target: "message.tool_computer_select_target",
  list_windows: "message.tool_computer_list_windows",
  observe: "message.tool_computer_observe",
  point_to: "message.tool_computer_point_to",
  annotate: "message.tool_computer_annotate",
  perform_action: "message.tool_computer_perform_action",
  act: "message.tool_computer_perform_action",
  verify_state: "message.tool_computer_verify_state",
  close_target: "message.tool_computer_close_target",
  deliver_files: "message.tool_deliver_files",
  send_message: "composer.send_message",
  list_targets: "message.tool_list_targets",
  generate_image: "message.tool_generate_image",
  edit_image: "message.tool_edit_image",
  browser: "message.tool_browser",
  show_widget: "message.tool_show_widget",
  read_terminal: "message.tool_read_terminal",
  channel_authorization: "capability.channel_auth_connect",
  connector_authorization: "message.tool_connector_authorization",
  command_contract: "message.tool_command_contract",
  start_thread: "message.tool_thread_start",
  message_thread: "message.tool_thread_message",
  close_thread: "message.tool_thread_close",
  rename_thread: "message.tool_thread_rename",
  list_threads: "message.tool_thread_list",
  message_coordinator: "message.tool_thread_report",
  schedule_follow_up: "message.tool_follow_up_schedule",
  cancel_follow_up: "message.tool_follow_up_cancel",
  list_follow_ups: "message.tool_follow_up_list",
  subagent_spawn: "message.tool_subagent_spawn",
  subagent_list: "message.tool_subagent_list",
  subagent_get: "message.tool_subagent_get",
  subagent_wait: "message.tool_subagent_wait",
  subagent_send: "message.tool_subagent_send",
  subagent_stop: "message.tool_subagent_stop",
};

// 主窗口里由更好的产品载体承接的宿主管道工具：交付文件卡、流内任务卡、跟进分隔条；线程与跟进的其余操作同属宿主机制。
const PERSONAL_PIPELINE_TOOLS: ReadonlySet<string> = new Set([
  "deliver_files",
  "start_thread",
  "message_thread",
  "close_thread",
  "rename_thread",
  "list_threads",
  "message_coordinator",
  "thread_contract",
  "schedule_follow_up",
  "cancel_follow_up",
  "list_follow_ups",
  "follow_up_contract",
]);

const INPUT_SUMMARY_KEYS = [
  "say",
  "file_path",
  "path",
  "url",
  "query",
  "pattern",
  "description",
  "task",
  "prompt",
  "objective",
  "logical_key",
  "result_summary",
  "reason",
] as const;

const COMMAND_SUMMARY_LIMIT = 50;

export function getToolTitle(toolName: string, input?: unknown): string {
  const semanticToolName = getSemanticToolName(toolName, input);
  return TOOL_TITLE_MAP[semanticToolName] ?? TOOL_TITLE_MAP[toolName] ?? humanizeToolName(semanticToolName);
}

export function getLocalizedToolTitle(
  toolName: string,
  t: (key: TranslationKey) => string,
  input?: unknown,
): string {
  const semanticToolName = getSemanticToolName(toolName, input);
  const titleKey = TOOL_TITLE_KEY_MAP[semanticToolName]
    ?? (semanticToolName.endsWith("_contract") && !TOOL_TITLE_MAP[semanticToolName] ? TOOL_TITLE_KEY_MAP.command_contract : undefined);
  return titleKey ? t(titleKey) : getToolTitle(semanticToolName);
}

/** 主窗口个人助理呈现里不显示的宿主管道工具（已有交付文件卡、任务卡或跟进分隔条承接）。 */
export function isPersonalPipelineTool(toolName: string, input?: unknown): boolean {
  return PERSONAL_PIPELINE_TOOLS.has(getSemanticToolName(toolName, input));
}

const MCP_TOOL_NAME_PATTERN = /^mcp__.+?__(.+)$/;

// 未登记的 MCP 工具不露出 `mcp__server__tool` 原名：取工具名本身，下划线换成空格。
function humanizeToolName(toolName: string): string {
  const match = toolName.match(MCP_TOOL_NAME_PATTERN);
  const bare = match?.[1] ?? toolName;
  return match ? bare.replace(/_+/g, " ").trim() || bare : toolName;
}

export function getLocalizedToolActivityLabel(
  toolName: string,
  t: (key: TranslationKey) => string,
  input?: unknown,
): string {
  const title = getLocalizedToolTitle(toolName, t, input);
  const detail = getCompactToolInputSummary(input);
  return detail ? `${title} ${detail}` : title;
}

export function getToolInputSummary(input: unknown): string | null {
  const record = asRecord(input);
  if (!record) return null;

  if (isRuntimeCommandInput(record)) {
    return getStringField(record, "operation") ??
      `${getStringField(record, "domain")}/${getStringField(record, "action")}`;
  }

  for (const key of INPUT_SUMMARY_KEYS) {
    const value = getStringField(record, key);
    if (value) return value;
  }

  const command = getStringField(record, "command");
  return command ? formatCommandSummary(command) : null;
}

export function getCompactToolInputSummary(input: unknown): string | null {
  const record = asRecord(input);
  if (!record) {
    return null;
  }
  for (const key of ["file_path", "path"] as const) {
    const value = getStringField(record, key);
    if (value) {
      return getPathLeaf(value);
    }
  }
  return getToolInputSummary(input);
}

function getPathLeaf(value: string): string {
  const trimmed = value.trim().replace(/[\\/]+$/, "");
  return trimmed.split(/[\\/]/).at(-1) || value;
}

function formatCommandSummary(command: string): string {
  const suffix = command.length > COMMAND_SUMMARY_LIMIT ? "..." : "";
  return `$ ${command.slice(0, COMMAND_SUMMARY_LIMIT)}${suffix}`;
}

const RUNTIME_COMMAND_PATTERN = /^\s*(?:"\$\{NEXUS_COMMAND_PATH\}"|&\s+"\$\{env:NEXUS_COMMAND_PATH\}")\s+--json\s+(goal|execution)\s+(contract|inspect|invoke)(?:\s|$)/;
const RUNTIME_COMMAND_OPERATION_PATTERN = /(?:^|\s)--operation\s+([a-z][a-z0-9_]*)(?:\s|$)/;
// Nexus 内建 MCP 服务的工具（交付文件、发消息、生图、浏览器等）按裸名识别。
const NEXUS_MCP_PREFIX = "mcp__nexus__";
const RUNTIME_COMMAND_DOMAINS: ReadonlySet<string> = new Set([
  "automation",
  "goal",
  "execution",
  "computer",
  "subagent",
  "follow_up",
  "thread",
]);
const RUNTIME_COMMAND_TOOL_NAMES = new Set([
  "mcp__nexus__command",
  "nexus__command",
  "nexus.command",
  "nexus/command",
]);

export function getSemanticToolName(toolName: string, input?: unknown): string {
  const record = asRecord(input);
  if (RUNTIME_COMMAND_TOOL_NAMES.has(toolName) && isRuntimeCommandInput(record)) {
    const domain = getStringField(record, "domain");
    const action = getStringField(record, "action");
    const operation = getStringField(record, "operation");
    if (domain === "automation") {
      return action === "contract" ? "automation_contract" : `automation_${action}`;
    }
    if (action === "contract") {
      return `${domain}_contract`;
    }
    if (domain === "subagent") {
      return `subagent_${action === "inspect" ? "list" : operation ?? action}`;
    }
    if (action === "inspect") {
      if (domain === "goal") return "get_goal";
      if (domain === "computer") return "get_computer";
      if (domain === "thread") return "list_threads";
      if (domain === "follow_up") return "list_follow_ups";
      return "get_execution";
    }
    return operation ?? toolName;
  }
  const builtIn = toolName.startsWith(NEXUS_MCP_PREFIX) ? toolName.slice(NEXUS_MCP_PREFIX.length) : null;
  if (builtIn && builtIn !== "command") {
    return builtIn;
  }
  if (toolName !== "Bash" && toolName !== "PowerShell") {
    return toolName;
  }
  const command = getStringField(record, "command");
  if (!command) {
    return toolName;
  }
  const invocation = command.match(RUNTIME_COMMAND_PATTERN);
  if (!invocation) {
    return toolName;
  }
  const [, domain, action] = invocation;
  if (action === "contract") {
    return `${domain}_contract`;
  }
  if (action === "inspect") {
    return domain === "goal" ? "get_goal" : "get_execution";
  }
  return command.match(RUNTIME_COMMAND_OPERATION_PATTERN)?.[1] ?? toolName;
}

function isRuntimeCommandInput(record: Record<string, unknown> | null): record is Record<string, unknown> {
  const domain = getStringField(record, "domain");
  const action = getStringField(record, "action");
  return domain !== null && RUNTIME_COMMAND_DOMAINS.has(domain) && action !== null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function getStringField(
  record: Record<string, unknown> | null,
  key: string,
): string | null {
  if (!record) return null;
  const value = record[key];
  return typeof value === "string" && value ? value : null;
}
