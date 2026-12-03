// INPUT: 中文空会话身份、共享欢迎组件与建议选择动作。
// OUTPUT: 验证 Agent 名称插值与建议按钮行为。
// POS: DM/Room 共享空会话欢迎面的 DOM 行为测试。

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ListChecks } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/shared/i18n/i18n-provider";
import { LOCALE_STORAGE_KEY } from "@/shared/i18n/messages";

import { ConversationEmptyIntroduction } from "./conversation-empty-introduction";

describe("ConversationEmptyIntroduction", () => {
  afterEach(() => vi.restoreAllMocks());
  beforeEach(() => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "zh");
  });

  it.each(["dm", "room"] as const)("contains rejected %s suggestion submissions", async (kind) => {
    const error = new Error("受理状态未知");
    error.name = "RequestAcceptanceUnknownError";
    const onSelect = vi.fn().mockRejectedValue(error);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<I18nProvider><ConversationEmptyIntroduction kind={kind} onSelect={onSelect} /></I18nProvider>);
    fireEvent.click(screen.getAllByRole("button")[0]);
    await waitFor(() => expect(log).toHaveBeenCalledWith(
      "[ConversationEmptyIntroduction] 快捷建议发送失败", error,
    ));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("leaves starter suggestions for the main agent to the home launchpad", () => {
    render(
      <I18nProvider>
        <ConversationEmptyIntroduction agentName="nexus" isMain kind="dm" onSelect={vi.fn()} />
      </I18nProvider>,
    );

    expect(screen.getByRole("heading", { name: "想让 Nexus 帮你管理什么？" })).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("replaces the agent introduction with host content and sends the full prompt", async () => {
    const onSelect = vi.fn().mockResolvedValue(undefined);
    render(
      <I18nProvider>
        <ConversationEmptyIntroduction
          agentName="nexus"
          content={{
            description: "协调者在 /work/app 里工作",
            suggestions: [{ icon: ListChecks, label: "制定计划", prompt: "帮我为这个项目制定计划" }],
            title: "在 app 里开始工作",
          }}
          isMain
          kind="dm"
          onSelect={onSelect}
        />
      </I18nProvider>,
    );

    expect(screen.getByRole("heading", { name: "在 app 里开始工作" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "想让 Nexus 帮你管理什么？" })).toBeNull();
    expect(screen.getByText("协调者在 /work/app 里工作")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "制定计划" }));
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith("帮我为这个项目制定计划"));
  });
});
