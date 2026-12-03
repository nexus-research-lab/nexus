// INPUT: 最小 DM Session、Composer 与嵌入编辑器身份。
// OUTPUT: 证明 Todo 来自 Session 自身投影，嵌入编辑器在同一次投影中隐藏 Execution/Todo。
// POS: DM 面板纯投影测试；不挂载 React 或发起会话请求。

import { describe, expect, it, vi } from "vitest";

import type { ExecutionView } from "@/types/conversation/execution";
import type { TodoItem } from "@/types/conversation/todo";

import { buildDmChatPanelViewModel } from "./dm-chat-panel-projection";

vi.mock("@/features/conversation/shared/execution/execution-process-model", async (importOriginal) => ({
  ...await importOriginal<object>(),
  isExecutionActivityVisible: () => true,
}));

const TODOS: TodoItem[] = [
  { active_form: "Writing tests", content: "Write tests", status: "in_progress" },
];

function buildSession() {
  const ref = { current: null };
  return {
    conversation: {
      history_gap_after_round_id: null,
      is_loading: false,
      is_session_loading: false,
      live_round_ids: [],
      load_round_window: vi.fn(),
      load_session: vi.fn(),
      messages: [],
      pending_permissions: [],
      reliability: null,
      runtime_phase: null,
      send_permission_response: vi.fn(() => true),
    },
    roundIndexItems: [],
    roundIndexResource: null,
    roundScrollRef: ref,
    scroll: {
      bottomAnchorRef: ref,
      feedRef: ref,
      isBottomScrollActive: () => false,
      isFollowingLatest: () => true,
      isUserScrollActive: () => false,
      liveLayoutActive: false,
      pauseFollowLatest: vi.fn(),
      scrollRef: ref,
      scrollToBottom: vi.fn(),
    },
    sessionKey: "agent:a1:dm:c1",
    taskRuns: [],
    timeline: { feed_round_ids: [], message_groups: new Map() },
    todos: TODOS,
  };
}

function build(embedded: boolean) {
  return buildDmChatPanelViewModel({
    composer: { inputQueueItems: [], isLoading: false } as never,
    conversationId: "c1",
    currentAgentAvatar: null,
    currentAgentName: "Agent",
    embeddedIntroduction: embedded
      ? {
          agentAvatar: null,
          agentName: "Agent",
          description: "",
          examples: [],
          examplesLabel: "",
          footer: "",
          title: "Editor",
        }
      : null,
    environment: { isMobileLayout: false, providerWarningVisible: false },
    introduction: null,
    execution: {
      dismiss: vi.fn(),
      execution: { status: "running" } as unknown as ExecutionView,
    },
    goal: { continuationHold: null, refreshSequence: 0 } as never,
    goalScopeLabel: "DM",
    historyDividerLabel: "History",
    onEditLastUserMessage: vi.fn(),
    onGoalChange: vi.fn(),
    session: buildSession() as never,
    workspaceAgentId: "a1",
  });
}

describe("buildDmChatPanelViewModel", () => {
  it("projects the session's own todos and identity without caller mutation", () => {
    const model = build(false);
    expect(model.todos).toBe(TODOS);
    expect(model.executionPanel).not.toBeNull();
    expect(model.conversationId).toBe("c1");
    expect(model.embedded).toBe(false);
    expect(model.embeddedIntroduction).toBeNull();
  });

  it("hides execution and todos for the embedded editor in the same projection", () => {
    const model = build(true);
    expect(model.embedded).toBe(true);
    expect(model.embeddedIntroduction?.title).toBe("Editor");
    expect(model.executionPanel).toBeNull();
    expect(model.todos).toEqual([]);
  });
});
