// INPUT: Nexus 内建工具、命令各 domain 与外部 MCP 工具的调用记录。
// OUTPUT: 本地化工具标题不露出 `mcp__*` 原名，以及主窗口管道工具判定的行为断言。
// POS: 工具活动文本投影的目标测试。
import { describe, expect, it } from "vitest";

import { MESSAGES } from "@/shared/i18n/messages.test-support";

import { getLocalizedToolTitle, isPersonalPipelineTool } from "./tool-activity";

const t = (key: keyof typeof MESSAGES.zh) => MESSAGES.zh[key];
const command = (domain: string, action: string, operation?: string) => ({ action, domain, ...(operation ? { operation } : {}) });

describe("tool activity", () => {
  it("never shows raw mcp tool names", () => {
    expect(getLocalizedToolTitle("mcp__nexus__deliver_files", t)).toBe("交付文件");
    expect(getLocalizedToolTitle("mcp__nexus__command", t, command("thread", "invoke", "start_thread"))).toBe("交给后台任务");
    expect(getLocalizedToolTitle("mcp__nexus__command", t, command("follow_up", "invoke", "schedule_follow_up"))).toBe("设置跟进");
    expect(getLocalizedToolTitle("mcp__nexus__command", t, command("thread", "contract"))).toBe("读取命令说明");
    expect(getLocalizedToolTitle("mcp__nexus__command", t, command("subagent", "invoke", "spawn"))).toBe("派出子智能体");
    expect(getLocalizedToolTitle("mcp__github__create_issue", t)).toBe("create issue");
  });

  it("marks only host pipeline tools as hidden in the main window", () => {
    expect(isPersonalPipelineTool("mcp__nexus__deliver_files")).toBe(true);
    expect(isPersonalPipelineTool("mcp__nexus__command", command("thread", "invoke", "start_thread"))).toBe(true);
    expect(isPersonalPipelineTool("mcp__nexus__command", command("follow_up", "inspect"))).toBe(true);
    expect(isPersonalPipelineTool("mcp__nexus__command", command("goal", "inspect"))).toBe(false);
    expect(isPersonalPipelineTool("Bash", { command: "ls" })).toBe(false);
  });
});
