// INPUT: ToolBlock 复制与展开动作资格。
// OUTPUT: 证明复制复用共享微型控件、阻止父行误触，且头部不再挂载权限决策按钮。
// POS: ToolBlock Header 动作 DOM 行为测试；工具状态投影由 tool-block-model 测试负责。

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/shared/i18n/i18n-provider";

import { ToolBlockHeaderActions } from "./tool-block-header-actions";

describe("ToolBlockHeaderActions", () => {
  it("uses the shared copy control without triggering the parent row", () => {
    const onCopyResult = vi.fn();
    const onParentClick = vi.fn();
    render(
      <I18nProvider>
        <div
          onClick={onParentClick}
          onKeyDown={() => undefined}
          role="button"
          tabIndex={0}
        >
          <ToolBlockHeaderActions
            canCopyResult
            canToggle
            copied
            expanded
            onCopyResult={onCopyResult}
          />
        </div>
      </I18nProvider>,
    );

    const copy = screen.getByRole("button", { name: /^(result copied|已复制结果)$/i });

    fireEvent.click(copy);
    expect(onCopyResult).toHaveBeenCalledOnce();
    expect(onParentClick).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /^(deny|拒绝|allow|允许)$/i }))
      .toBeNull();
  });
});
