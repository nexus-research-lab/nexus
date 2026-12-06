// INPUT: 个人助理呈现（主窗口与项目对话）下的 Composer Footer 与一份 Session 设置控制器。
// OUTPUT: 个人助理呈现仍保留权限模式与模型选择，可以直接切换权限。
// POS: Footer 呈现开关的行为回归。

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, type ReactNode } from "react";
import { expect, it, vi } from "vitest";

import { ConversationPresentationContext } from "@/features/conversation/shared/conversation-presentation";
import { I18N_CONTEXT } from "@/shared/i18n/i18n-context";

import { ComposerFooter } from "./composer-footer";
import type { ComposerFooterProps } from "./composer-footer-model";
import { makeController } from "./composer-session-settings.test-support";

function Localized({ children }: { children: ReactNode }) {
  return <I18N_CONTEXT.Provider value={{ locale: "zh", setLocale: vi.fn(), t: (key) => key }}>{children}</I18N_CONTEXT.Provider>;
}

function footerProps(sessionSettingsController = makeController()): ComposerFooterProps {
  return {
    actionButtonRef: createRef<HTMLButtonElement>(),
    activeError: null,
    canCreateGoal: false,
    canUsePlan: false,
    canUseWorkGraphDistillations: false,
    charCount: 0,
    contextUsage: null,
    goalModeExtra: null,
    goalScopeLabel: "",
    historyIndex: -1,
    inputHistoryLength: 0,
    isActionMenuOpen: false,
    isGoalConfirming: false,
    isGoalCreating: false,
    isGoalMode: false,
    isNearLimit: false,
    isOverLimit: false,
    isPlanMode: false,
    isPreparingAttachments: false,
    localDirectoriesController: {
      available: false, chooseDirectory: vi.fn(async () => undefined), directories: [], failure: null,
      loading: false, reload: vi.fn(), removeDirectory: vi.fn(async () => undefined), saving: false,
    },
    maxLength: 10_000,
    onActionMenuClose: vi.fn(),
    onActionMenuToggle: vi.fn(),
    onAttachmentSelect: vi.fn(),
    onCancelGoal: vi.fn(),
    onGoalToggle: vi.fn(),
    onLocalDirectorySelect: vi.fn(),
    onPlanToggle: vi.fn(),
    onWorkGraphDistillationsSelect: vi.fn(),
    runtimeActivity: null,
    sessionSettingsController,
    showActionMenu: false,
    submit: {
      isDisabled: true, isGoalCreating: false, isGoalMode: false, isPreparingAttachments: false,
      onSend: vi.fn(), sendLabel: "send", shouldStop: false, stopLabel: "stop",
    },
    toolSurfaceLocked: false,
  };
}

it("keeps the permission mode next to the model picker in the personal presentation", async () => {
  const user = userEvent.setup();
  const controller = makeController();
  render(
    <Localized>
      <ConversationPresentationContext.Provider value={{ personal: true, threadScope: { kind: "project", projectId: "proj_1" } }}>
        <ComposerFooter {...footerProps(controller)} />
      </ConversationPresentationContext.Provider>
    </Localized>,
  );

  await user.click(screen.getByRole("button", { name: "composer.session_permission" }));
  await user.click(screen.getByRole("menuitem", { name: /agent_options\.advanced\.permission\.bypass\.label/ }));
  expect(controller.updatePermission).toHaveBeenCalledWith("bypassPermissions");
});
