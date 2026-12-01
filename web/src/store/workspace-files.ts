/**
 * Workspace Files Store
 *
 * [INPUT]: 依赖 zustand，依赖 @/types/agent/agent
 * [OUTPUT]: 对外提供 useWorkspaceFilesStore（含按 Agent 单飞的缺失预载）与 owner reset
 * [POS]: store 层共享 owner-scoped workspace 文件列表，用于跨组件判断文件是否存在
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */

import { create } from 'zustand';

import { getWorkspaceFilesApi } from '@/lib/api/agent/agent-api';
import { WorkspaceFileEntry } from '@/types/agent/agent';

const requestVersionByAgent = new Map<string, number>();
// 缺失预载按 Agent 单飞：多个 Agent 并发加载时，任一完成引起的重渲染不得重发其余在途请求。
const inflightEnsureByAgent = new Map<string, Promise<WorkspaceFileEntry[]>>();
let workspaceFilesOwnerRevision = 0;

function nextRequestVersion(agentId: string): number {
  const nextVersion = (requestVersionByAgent.get(agentId) ?? 0) + 1;
  requestVersionByAgent.set(agentId, nextVersion);
  return nextVersion;
}

function isCurrentRequest(
  agentId: string,
  requestVersion: number,
  ownerRevision: number,
): boolean {
  return workspaceFilesOwnerRevision === ownerRevision
    && requestVersionByAgent.get(agentId) === requestVersion;
}

interface WorkspaceFilesStoreState {
  files_by_agent: Record<string, WorkspaceFileEntry[]>;
  // 一次性「打开文件时请求切到的归属 Agent」：消息区点资产带上 workspace_agent_id，
  // workspace 面板消费后切换 selectedAgentId 并清空，避免污染用户的手动切换。
  requested_open_agent_id: string | null;
  set_files: (agentId: string, files: WorkspaceFileEntry[]) => void;
  clear_agent: (agentId: string) => void;
  refresh_files: (agentId: string) => Promise<WorkspaceFileEntry[]>;
  /** 仅在没有快照时读取一次；在途请求复用同一 Promise。显式刷新仍走 refresh_files。 */
  ensure_files: (agentId: string) => Promise<WorkspaceFileEntry[]>;
  request_open_agent: (agentId: string | null) => void;
}

export const useWorkspaceFilesStore = create<WorkspaceFilesStoreState>()((set, get) => ({
  files_by_agent: {},
  requested_open_agent_id: null,

  request_open_agent: (agentId) => {
    set({ requested_open_agent_id: agentId ? agentId.trim() || null : null });
  },

  set_files: (agentId, files) => {
    nextRequestVersion(agentId);
    set((state) => ({
      files_by_agent: {
        ...state.files_by_agent,
        [agentId]: files,
      },
    }));
  },

  clear_agent: (agentId) => {
    nextRequestVersion(agentId);
    inflightEnsureByAgent.delete(agentId);
    set((state) => {
      const next = { ...state.files_by_agent };
      delete next[agentId];
      return { files_by_agent: next };
    });
  },

  refresh_files: async (agentId) => {
    const ownerRevision = workspaceFilesOwnerRevision;
    const requestVersion = nextRequestVersion(agentId);
    const files = await getWorkspaceFilesApi(agentId);
    if (!isCurrentRequest(agentId, requestVersion, ownerRevision)) {
      return files;
    }
    set((state) => ({
      files_by_agent: {
        ...state.files_by_agent,
        [agentId]: files,
      },
    }));
    return files;
  },

  ensure_files: (agentId) => {
    const existing = get().files_by_agent[agentId];
    if (existing) {
      return Promise.resolve(existing);
    }
    const inflight = inflightEnsureByAgent.get(agentId);
    if (inflight) {
      return inflight;
    }
    const request = get().refresh_files(agentId).finally(() => {
      if (inflightEnsureByAgent.get(agentId) === request) {
        inflightEnsureByAgent.delete(agentId);
      }
    });
    inflightEnsureByAgent.set(agentId, request);
    return request;
  },
}));

/** Auth owner 变化时清空文件快照，并拒绝旧 owner 的迟到读取。 */
export function resetWorkspaceFilesOwnerScope(): void {
  workspaceFilesOwnerRevision += 1;
  requestVersionByAgent.clear();
  inflightEnsureByAgent.clear();
  useWorkspaceFilesStore.setState({
    files_by_agent: {},
    requested_open_agent_id: null,
  });
}
