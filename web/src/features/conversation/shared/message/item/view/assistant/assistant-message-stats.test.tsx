// INPUT: Assistant 页脚复制、记忆引用动作与最小统计状态。
// OUTPUT: 证明页脚复用共享微型 IconButton、Popover Typography 并保持动作行为。
// POS: Assistant 页脚 DOM 行为测试；统计值与 Goal 回执格式由纯模型测试负责。

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/shared/i18n/i18n-provider";

import { AssistantMessageStats } from "./assistant-message-stats";

describe("AssistantMessageStats", () => {
  it("uses a shared micro action for copy and keeps telemetry in the details tooltip", () => {
    const onCopy = vi.fn().mockResolvedValue(undefined);
    render(
      <I18nProvider>
        <AssistantMessageStats
          copied
          goalCompletionReceipt={null}
          memories={[]}
          model="glm-5.3-flash"
          onCopy={onCopy}
          stats={{ cacheReadTokens: null, cost: null, duration: "19.3s", tokens: null }}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /copy reply|复制回答/i }));
    expect(onCopy).toHaveBeenCalledOnce();
    expect(screen.queryByText("19.3s")).toBeNull();
    expect(screen.getByRole("button", { name: /19\.3s · glm-5\.3-flash/ })).toBeTruthy();
  });

  it("opens referenced memories from a shared round action and semantic popover text", () => {
    render(
      <I18nProvider>
        <AssistantMessageStats
          copied={false}
          goalCompletionReceipt={null}
          memories={[{
            description: "The user prefers compact controls.",
            name: "ui-preference",
          }]}
          stats={null}
        />
      </I18nProvider>,
    );

    const trigger = screen.getByRole("button", {
      name: /referenced memories|引用的记忆/i,
    });

    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", {
      name: /referenced memories|引用的记忆/i,
    });
    expect(dialog.id).toBe(trigger.getAttribute("aria-controls"));

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", {
      name: /referenced memories|引用的记忆/i,
    })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
