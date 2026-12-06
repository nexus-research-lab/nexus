// INPUT: 回复开出的任务引用、对话呈现里的线程作用域与该作用域的任务快照。
// OUTPUT: 项目对话的流内任务卡读项目任务快照（实时标题与状态），点开项目任务；未声明作用域时读主窗口快照。
// POS: 流内任务卡按对话所属作用域取任务的回归。
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { ConversationPresentationContext, type ConversationPresentation } from "@/features/conversation/shared/conversation-presentation";
import { I18nProvider } from "@/shared/i18n/i18n-provider";
import type { ThreadScope, ThreadView } from "@/types/conversation/conversation";

import { ThreadReferenceList } from "./thread-reference";

const residentThreads = vi.hoisted(() => ({
  byScope: new Map<string, ThreadView[]>(),
  requested: [] as (ThreadScope | null)[],
}));

vi.mock("./resident-threads-resource", () => ({
  useResidentThreads: (scope: ThreadScope | null) => {
    residentThreads.requested.push(scope);
    const key = scope ? (scope.kind === "project" ? `project:${scope.projectId}` : "main") : "";
    return { reload: () => undefined, status: "ready", threads: residentThreads.byScope.get(key) ?? [] };
  },
}));

function thread(threadId: string, title: string, status: ThreadView["status"]): ThreadView {
  return {
    created_at: "2026-12-06T05:00:00Z",
    created_by: "coordinator",
    status,
    thread_id: threadId,
    title,
    updated_at: "2026-12-06T05:00:00Z",
  };
}

function renderReferences(presentation: ConversationPresentation) {
  return render(
    <I18nProvider>
      <ConversationPresentationContext.Provider value={presentation}>
        <ThreadReferenceList references={[{ status: "working", threadId: "thr_1", title: "画秦始皇叠罗汉骑行图" }]} />
      </ConversationPresentationContext.Provider>
    </I18nProvider>,
  );
}

beforeEach(() => {
  residentThreads.byScope.clear();
  residentThreads.requested.length = 0;
});

it("reads the project task snapshot in a project chat and opens the project task", () => {
  const projectScope: ThreadScope = { kind: "project", projectId: "proj_1" };
  residentThreads.byScope.set("project:proj_1", [thread("thr_1", "画秦始皇叠罗汉骑行图（宇宙飞船）", "ready")]);
  const onOpenThread = vi.fn();

  renderReferences({ onOpenThread, personal: true, threadScope: projectScope });

  expect(residentThreads.requested).toContainEqual(projectScope);
  const card = screen.getByRole("button", { name: /画秦始皇叠罗汉骑行图（宇宙飞船）/ });
  fireEvent.click(card);
  expect(onOpenThread).toHaveBeenCalledWith("thr_1");
});

it("falls back to the main window task snapshot when no scope is declared", () => {
  residentThreads.byScope.set("main", [thread("thr_1", "主窗口里的任务", "done")]);

  renderReferences({ personal: true });

  expect(residentThreads.requested).toContainEqual({ kind: "main" });
  expect(screen.getByRole("group", { name: /主窗口里的任务/ })).toBeTruthy();
});
