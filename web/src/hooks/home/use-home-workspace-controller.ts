// INPUT: 当前 Agent 与工作区预载范围。
// OUTPUT: 文件打开目标、预载与辅助面板受限百分比；鼠标/键盘共用尺寸 owner。
// POS: 首页工作区协调；拖动与键盘的像素换算归 Room 右栏布局，文件请求归 store。

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import {
  clampHomeSidePanelWidthPercent,
  HOME_SIDE_PANEL_DEFAULT_WIDTH_PERCENT,
} from "@/shared/ui/layout/home-layout";
import { useResettableState } from "@/shared/lib/react/use-resettable-state";
import { useWorkspaceFilesStore } from "@/store/workspace-files";
import { TodoItem } from "@/types/conversation/todo";
import { HomeWorkspaceControllerOptions } from "@/types/app/workspace";

export function useHomeWorkspaceController({
  currentAgentId,
  workspaceAgentIds,
}: HomeWorkspaceControllerOptions) {
  const agentResetKey = currentAgentId ? "has-agent" : "no-agent";
  const [activeWorkspacePath, setActiveWorkspacePath] = useResettableState<string | null>(null, agentResetKey);
  const [sidePanelWidthPercent, setSidePanelWidthPercent] = useState(HOME_SIDE_PANEL_DEFAULT_WIDTH_PERCENT);
  const [currentTodos, setCurrentTodos] = useResettableState<TodoItem[]>([], agentResetKey);
  const ensureFiles = useWorkspaceFilesStore((state) => state.ensure_files);
  const requestOpenAgent = useWorkspaceFilesStore((state) => state.request_open_agent);

  const preloadWorkspaceAgentIds = useMemo(() => {
    const agentIds = new Set<string>();
    if (currentAgentId) {
      agentIds.add(currentAgentId);
    }
    for (const agentId of workspaceAgentIds ?? []) {
      const normalizedAgentId = agentId.trim();
      if (normalizedAgentId) {
        agentIds.add(normalizedAgentId);
      }
    }
    return Array.from(agentIds);
  }, [currentAgentId, workspaceAgentIds]);

  // 只订阅“仍缺快照的 Agent”这一字符串投影：其他 Agent 的文件刷新不会让 Room 页面重渲染，
  // owner 重置或 clear_agent 清掉快照后仍会重新预载。
  const missingWorkspaceAgentKey = useWorkspaceFilesStore((state) => (
    preloadWorkspaceAgentIds
      .filter((agentId) => !state.files_by_agent[agentId])
      .join("\n")
  ));

  useEffect(() => {
    if (!missingWorkspaceAgentKey) {
      return;
    }
    for (const agentId of missingWorkspaceAgentKey.split("\n")) {
      // 消息区文件按钮依赖这份缓存解析路径；失败由工作区展示，不阻断聊天。
      // ensure_files 按 Agent 单飞，其他 Agent 完成触发的重跑不会重发在途请求。
      void ensureFiles(agentId).catch(() => undefined);
    }
  }, [ensureFiles, missingWorkspaceAgentKey]);

  const handleOpenWorkspaceFile = useCallback((path: string | null, workspaceAgentId?: string | null) => {
    // 对话区点击文件引用的语义应当始终是“打开这个文件”，
    // 不能因为重复点击同一路径就把编辑器反向关掉。
    setActiveWorkspacePath(path);
    // 资产带上归属 Agent 时（群聊里文件可能属于别的 Agent），请求 workspace 面板切到它，
    // 否则会在当前选中 Agent 名下取不到文件 → “资源不存在”。
    if (path && workspaceAgentId?.trim()) {
      requestOpenAgent(workspaceAgentId);
    }
  }, [requestOpenAgent, setActiveWorkspacePath]);

  const handleSidePanelWidthChange = useCallback((width: number) => {
    if (Number.isFinite(width)) setSidePanelWidthPercent(clampHomeSidePanelWidthPercent(width));
  }, []);

  return {
    activeWorkspacePath,
    sidePanelWidthPercent,
    currentTodos,
    setCurrentTodos,
    handleOpenWorkspaceFile,
    handleSidePanelWidthChange,
  };
}
