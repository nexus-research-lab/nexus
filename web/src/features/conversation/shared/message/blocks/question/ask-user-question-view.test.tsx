// INPUT: 结构化问题、回答草稿、交互状态与提交/拒绝命令。
// OUTPUT: 证明问答视图复用共享动作/排版，同时保持选项、自定义回答、顶行翻页/折叠/跳过和终态行为。
// POS: AskUserQuestion 纯视图 DOM 合同；草稿原子更新与异步提交事务由 model/controller 测试负责。

import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { I18N_CONTEXT } from "@/shared/i18n/i18n-context";

import { AskUserQuestionView } from "./ask-user-question-view";

const QUESTION = {
  header: "研究口径",
  multi_select: false,
  options: [{
    description: "先保证结论稳健",
    label: "保守",
  }],
  question: "这次分析采用哪种研究口径？",
};

function renderView(
  overrides: Partial<Parameters<typeof AskUserQuestionView>[0]> = {},
) {
  const props: Parameters<typeof AskUserQuestionView>[0] = {
    answerSummary: "",
    draft: [{ customAnswer: "", selectedOptions: new Set<string>() }],
    draftComplete: false,
    expanded: true,
    isSubmitting: false,
    onDeny: vi.fn(),
    onSubmit: vi.fn(),
    onToggleOption: vi.fn(),
    onUpdateCustomAnswer: vi.fn(),
    questions: [QUESTION],
    readOnly: false,
    status: "active",
    submitEnabled: true,
    ...overrides,
  };
  const result = render(
    <I18N_CONTEXT.Provider
      value={{ locale: "zh", setLocale: vi.fn(), t: (key) => key }}
    >
      <AskUserQuestionView {...props} />
    </I18N_CONTEXT.Provider>,
  );
  return { ...result, props };
}

describe("AskUserQuestionView", () => {
  it("freezes both answers and decisions while submission is pending", async () => {
    const user = userEvent.setup();
    const { props } = renderView({ isSubmitting: true, submitEnabled: false, draft: [{ customAnswer: "Submitted answer", selectedOptions: new Set<string>() }] });
    for (const control of screen.getAllByRole("radio").concat(screen.getByRole("textbox"), screen.getAllByRole("button"))) {
      expect(control.matches(":disabled")).toBe(true);
    }
    await user.click(screen.getByRole("radio"));
    await user.type(screen.getByRole("textbox"), "late answer");
    expect(props.onToggleOption).not.toHaveBeenCalled();
    expect(props.onUpdateCustomAnswer).not.toHaveBeenCalled();
  });

  it("uses shared decision actions without changing question input behavior", async () => {
    const user = userEvent.setup();
    const { props } = renderView();
    const parentClick = vi.fn();
    document.body.addEventListener("click", parentClick);

    const deny = screen.getByRole("button", { name: "composer.question_dismiss" });
    const submit = screen.getByRole("button", { name: "composer.question_submit" });

    expect(deny.getAttribute("type")).toBe("button");
    expect(submit.getAttribute("type")).toBe("button");

    await user.click(deny);
    await user.click(submit);
    expect(props.onDeny).toHaveBeenCalledTimes(1);
    expect(props.onSubmit).toHaveBeenCalledTimes(1);
    expect(parentClick).not.toHaveBeenCalled();
    document.body.removeEventListener("click", parentClick);

    await user.click(screen.getByText("保守"));
    expect(props.onToggleOption).toHaveBeenCalledWith(0, "保守");

    // 自定义回答平时收起成一行入口，点开才出现输入框。
    expect(screen.queryByRole("textbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "composer.question_custom_answer_open" }));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "补充回答" },
    });
    expect(props.onUpdateCustomAnswer).toHaveBeenCalledWith(0, "补充回答");

  });

  it("uses semantic typography for the collapsed terminal resolution", () => {
    renderView({
      answerSummary: "保守",
      expanded: false,
      onDeny: undefined,
      status: "submitted",
      submitEnabled: false,
    });

    expect(screen.queryByRole("button", { name: "composer.question_submit" }))
      .toBeNull();
  });

  it("shows one question at a time and advances after a single-select pick", () => {
    vi.useFakeTimers();
    try {
      const second = {
        header: "回复风格",
        multi_select: false,
        options: [{ label: "简洁直接 (Recommended)" }, { label: "详细展开" }],
        question: "回复风格想要哪种？",
      };
      const { props } = renderView({
        draft: [
          { customAnswer: "", selectedOptions: new Set<string>() },
          { customAnswer: "", selectedOptions: new Set<string>() },
        ],
        questions: [QUESTION, second],
      });

      expect(screen.getByText(QUESTION.question)).toBeTruthy();
      expect(screen.queryByText(second.question)).toBeNull();
      expect(screen.queryByRole("button", { name: "composer.question_submit" })).toBeNull();

      fireEvent.click(screen.getByText("保守"));
      expect(props.onToggleOption).toHaveBeenCalledWith(0, "保守");
      act(() => {
        vi.advanceTimersByTime(200);
      });

      expect(screen.queryByText(QUESTION.question)).toBeNull();
      expect(screen.getByText(second.question)).toBeTruthy();
      // 推荐后缀拆成独立标记，提交时仍使用原始标签。
      expect(screen.getByText("简洁直接")).toBeTruthy();
      expect(screen.getByText("settings.providers.model_recommended")).toBeTruthy();
      fireEvent.click(screen.getByText("简洁直接"));
      expect(props.onToggleOption).toHaveBeenLastCalledWith(1, "简洁直接 (Recommended)");
      expect(screen.getByRole("button", { name: "composer.question_submit" })).toBeTruthy();

      expect(screen.getByText("2/2")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "composer.question_page_previous" }));
      expect(screen.getByText(QUESTION.question)).toBeTruthy();
      expect(screen.getByText("1/2")).toBeTruthy();
      expect((screen.getByRole("button", { name: "composer.question_page_previous" }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "composer.question_page_next" }));
      expect(screen.getByText(second.question)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("names the options by the visible question and collapses to the title row", async () => {
    const user = userEvent.setup();
    renderView();
    expect(screen.getByRole("group", { name: QUESTION.question })).toBeTruthy();
    // 单题不显示翻页。
    expect(screen.queryByRole("navigation")).toBeNull();

    await user.click(screen.getByRole("button", { name: "composer.question_collapse" }));
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button", { name: "composer.question_submit" })).toBeNull();
    expect(screen.getByText(QUESTION.question)).toBeTruthy();
    expect(document.querySelector('[data-composer-interaction-collapsed="true"]')).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "composer.question_expand" }));
    expect(screen.getByRole("radio")).toBeTruthy();
  });
});
