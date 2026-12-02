// INPUT: Agent 目录卡片的身份、元数据与详情/聊天动作。
// OUTPUT: 证明网格和列表复用共享视觉原语且动作边界互不串联。
// POS: Contacts Agent 卡片 DOM 合同；不覆盖目录筛选或详情保存。

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { getInitialAgentOptions } from "@/config/runtime-options";
import { I18N_CONTEXT } from "@/shared/i18n/i18n-context";
import type { Agent } from "@/types/agent/agent";

import { ContactsAgentCard } from "./contacts-agent-card";

const AGENT: Agent = {
  agent_id: "agent-1",
  avatar: null,
  business_tags: ["研究", "写作", "自动化"],
  created_at: 1_735_689_600_000,
  description: "整理资料并撰写报告",
  name: "Researcher",
  options: {
    allowed_tools: ["Read", "Write"],
    permission_mode: "acceptEdits",
    provider: "anthropic",
  },
  skills_count: 3,
  status: "idle",
  workspace_path: "/workspace/researcher",
};

function renderCard(view: "grid" | "list", agent: Agent = AGENT, serial?: number) {
  const actions = {
    onOpenProfile: vi.fn(),
    onOpenRoom: vi.fn(),
  };
  const result = render(
    <I18N_CONTEXT.Provider
      value={{ locale: "zh", setLocale: vi.fn(), t: (key) => key }}
    >
      <ContactsAgentCard agent={agent} serial={serial} view={view} {...actions} />
    </I18N_CONTEXT.Provider>,
  );
  return { ...result, actions };
}

describe("ContactsAgentCard", () => {
  it("opens the profile from the badge and chats from the separate action", () => {
    const { actions } = renderCard("grid", AGENT, 7);
    fireEvent.click(screen.getByRole("button", { name: "common.edit Researcher" }));
    expect(actions.onOpenProfile).toHaveBeenCalledTimes(1);
    expect(actions.onOpenRoom).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "contacts.chat Researcher" }));
    expect(actions.onOpenRoom).toHaveBeenCalledTimes(1);
    expect(actions.onOpenProfile).toHaveBeenCalledTimes(1);
    expect(screen.getByText("No.007")).toBeTruthy();
  });

  it.each(["grid", "list"] as const)("hides default permission and provider in %s view", (view) => {
    renderCard(view, {
      ...AGENT,
      options: { ...AGENT.options, permission_mode: getInitialAgentOptions().permission_mode, provider: "" },
    });
    expect(screen.queryByText("contacts.metadata.permission")).toBeNull();
    expect(screen.queryByText("contacts.metadata.provider")).toBeNull();
    expect(screen.queryByText("agent_options.advanced.permission.auto.label")).toBeNull();
  });
});
