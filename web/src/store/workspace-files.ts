/**
 * Workspace Files Store
 *
 * [INPUT]: 依赖 zustand，依赖 @/lib/api/agent/agent-api 与 @/types/agent/agent
 * [OUTPUT]: 对外提供按目录懒加载、单飞合并缓存的 useWorkspaceFilesStore 与 owner reset
 * [POS]: store 层共享 owner-scoped workspace 文件索引；大仓库只按展开目录增量读取，不强制全量遍历
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */

import { create } from "zustand";

import { parseProjectIdFromScopeKey } from "@/hooks/agent/workspace-file-scope-model";
import {
  getWorkspaceFilesApi,
  getWorkspaceTreeApi,
} from "@/lib/api/agent/agent-api";
import { listProjectWorkDirApi } from "@/lib/api/project/project-api";
import type { WorkspaceFileEntry } from "@/types/agent/agent";

export interface WorkspaceDirectoryCacheEntry {
  dir: string;
  entries: WorkspaceFileEntry[];
  truncated: boolean;
}

const requestVersionByAgent = new Map<string, number>();
const inflightEnsureByAgent = new Map<string, Promise<WorkspaceFileEntry[]>>();
const inflightDirByKey = new Map<string, Promise<WorkspaceFileEntry[]>>();
let workspaceFilesOwnerRevision = 0;

function normalizeDirPath(dir: string): string {
  const normalized = dir.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  return normalized === "." ? "" : normalized;
}

function dirRequestKey(agentId: string, dir: string): string {
  return `${agentId}\u0000${normalizeDirPath(dir)}`;
}

function nextRequestVersion(agentId: string): number {
  const nextVersion = (requestVersionByAgent.get(agentId) ?? 0) + 1;
  requestVersionByAgent.set(agentId, nextVersion);
  return nextVersion;
}

function currentRequestVersion(agentId: string): number {
  return requestVersionByAgent.get(agentId) ?? 0;
}

function isCurrentAgentRequest(
  agentId: string,
  requestVersion: number,
  ownerRevision: number,
): boolean {
  return workspaceFilesOwnerRevision === ownerRevision
    && currentRequestVersion(agentId) === requestVersion;
}

/** 将已加载的各目录条目去重合并为扁平列表，供树与路径解析共享消费。 */
function mergeDirectoryEntries(
  dirs: Record<string, WorkspaceDirectoryCacheEntry>,
): WorkspaceFileEntry[] {
  const byPath = new Map<string, WorkspaceFileEntry>();
  for (const listing of Object.values(dirs)) {
    for (const entry of listing.entries) {
      byPath.set(entry.path, entry);
    }
  }
  return Array.from(byPath.values());
}

/** 将兼容全量快照按父目录分组，便于后续按目录增量更新。 */
function indexFlatEntriesByDirectory(
  files: WorkspaceFileEntry[],
): Record<string, WorkspaceDirectoryCacheEntry> {
  const grouped = new Map<string, WorkspaceFileEntry[]>();
  grouped.set("", []);
  for (const entry of files) {
    const slash = entry.path.lastIndexOf("/");
    const parent = slash === -1 ? "" : entry.path.slice(0, slash);
    const list = grouped.get(parent) ?? [];
    list.push(entry);
    grouped.set(parent, list);
  }
  const result: Record<string, WorkspaceDirectoryCacheEntry> = {};
  for (const [dir, entries] of grouped.entries()) {
    result[dir] = { dir, entries, truncated: false };
  }
  return result;
}

function setLoadingDirectoryFlag(
  current: Record<string, Record<string, boolean>>,
  agentId: string,
  dir: string,
  loading: boolean,
): Record<string, Record<string, boolean>> {
  const agentMap = { ...(current[agentId] ?? {}) };
  if (loading) {
    agentMap[dir] = true;
  } else {
    delete agentMap[dir];
  }
  return {
    ...current,
    [agentId]: agentMap,
  };
}

interface WorkspaceFilesStoreState {
  files_by_agent: Record<string, WorkspaceFileEntry[]>;
  dirs_by_agent: Record<string, Record<string, WorkspaceDirectoryCacheEntry>>;
  loading_dirs_by_agent: Record<string, Record<string, boolean>>;
  // 一次性「打开文件时请求切到的归属 Agent」：消息区点资产带上 workspace_agent_id，
  // workspace 面板消费后切换 selectedAgentId 并清空，避免污染用户的手动切换。
  requested_open_agent_id: string | null;
  set_files: (agentId: string, files: WorkspaceFileEntry[]) => void;
  clear_agent: (agentId: string) => void;
  /** 兼容全量读取；新路径优先使用 load_directory / ensure_root。 */
  refresh_files: (agentId: string) => Promise<WorkspaceFileEntry[]>;
  /** 仅在没有快照时读取一次；在途请求复用同一 Promise。 */
  ensure_files: (agentId: string) => Promise<WorkspaceFileEntry[]>;
  /** 按单目录懒加载；force=false 时命中目录缓存直接返回，同目录并发单飞。 */
  load_directory: (
    agentId: string,
    dir?: string,
    force?: boolean,
  ) => Promise<WorkspaceFileEntry[]>;
  /** 仅浅层预载根目录（不递归全仓），替代多成员全量遍历。 */
  ensure_root: (agentId: string) => Promise<WorkspaceFileEntry[]>;
  /** 重新拉取该 Agent 当前已展开/缓存的目录（根 + 已加载子目录）。 */
  reload_loaded_directories: (agentId: string) => Promise<WorkspaceFileEntry[]>;
  /** 清除指定父目录缓存，下次读取或实时刷新时重新获取。 */
  invalidate_directory: (agentId: string, dir: string) => void;
  request_open_agent: (agentId: string | null) => void;
}

export const useWorkspaceFilesStore = create<WorkspaceFilesStoreState>()((set, get) => ({
  files_by_agent: {},
  dirs_by_agent: {},
  loading_dirs_by_agent: {},
  requested_open_agent_id: null,

  request_open_agent: (agentId) => {
    set({ requested_open_agent_id: agentId ? agentId.trim() || null : null });
  },

  set_files: (agentId, files) => {
    nextRequestVersion(agentId);
    const dirs = indexFlatEntriesByDirectory(files);
    set((state) => ({
      files_by_agent: {
        ...state.files_by_agent,
        [agentId]: files,
      },
      dirs_by_agent: {
        ...state.dirs_by_agent,
        [agentId]: dirs,
      },
    }));
  },

  clear_agent: (agentId) => {
    nextRequestVersion(agentId);
    inflightEnsureByAgent.delete(agentId);
    for (const key of Array.from(inflightDirByKey.keys())) {
      if (key.startsWith(`${agentId}\u0000`)) {
        inflightDirByKey.delete(key);
      }
    }
    set((state) => {
      const nextFiles = { ...state.files_by_agent };
      const nextDirs = { ...state.dirs_by_agent };
      const nextLoading = { ...state.loading_dirs_by_agent };
      delete nextFiles[agentId];
      delete nextDirs[agentId];
      delete nextLoading[agentId];
      return {
        files_by_agent: nextFiles,
        dirs_by_agent: nextDirs,
        loading_dirs_by_agent: nextLoading,
      };
    });
  },

  refresh_files: async (agentId) => {
    const ownerRevision = workspaceFilesOwnerRevision;
    const requestVersion = nextRequestVersion(agentId);
    const files = await getWorkspaceFilesApi(agentId);
    if (!isCurrentAgentRequest(agentId, requestVersion, ownerRevision)) {
      return files;
    }
    const dirs = indexFlatEntriesByDirectory(files);
    set((state) => ({
      files_by_agent: {
        ...state.files_by_agent,
        [agentId]: files,
      },
      dirs_by_agent: {
        ...state.dirs_by_agent,
        [agentId]: dirs,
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

  load_directory: (agentId, dir = "", force = false) => {
    const normalizedDir = normalizeDirPath(dir);
    const cached = get().dirs_by_agent[agentId]?.[normalizedDir];
    if (!force && cached) {
      return Promise.resolve(cached.entries);
    }
    const key = dirRequestKey(agentId, normalizedDir);
    const inflight = inflightDirByKey.get(key);
    if (inflight) {
      return inflight;
    }
    const ownerRevision = workspaceFilesOwnerRevision;
    const baseAgentVersion = currentRequestVersion(agentId);
    set((state) => ({
      loading_dirs_by_agent: setLoadingDirectoryFlag(
        state.loading_dirs_by_agent,
        agentId,
        normalizedDir,
        true,
      ),
    }));

    const projectId = parseProjectIdFromScopeKey(agentId);
    const request = (projectId
      ? listProjectWorkDirApi(projectId, normalizedDir)
      : getWorkspaceTreeApi(agentId, normalizedDir))
      .then((listing) => {
        if (!isCurrentAgentRequest(agentId, baseAgentVersion, ownerRevision)) {
          return listing.entries;
        }
        set((state) => {
          const previousDirs = state.dirs_by_agent[agentId] ?? {};
          const nextDirs: Record<string, WorkspaceDirectoryCacheEntry> = {
            ...previousDirs,
            [normalizedDir]: {
              dir: normalizedDir,
              entries: listing.entries,
              truncated: listing.truncated,
            },
          };
          // 若某子目录已从当前目录条目中消失，同步清理其过期的子目录缓存。
          const activeChildDirs = new Set(
            listing.entries.filter((entry) => entry.is_dir).map((entry) => entry.path),
          );
          const prefix = normalizedDir ? `${normalizedDir}/` : "";
          for (const cachedDir of Object.keys(nextDirs)) {
            if (!cachedDir || cachedDir === normalizedDir) {
              continue;
            }
            if (prefix && !cachedDir.startsWith(prefix)) {
              continue;
            }
            const rest = prefix ? cachedDir.slice(prefix.length) : cachedDir;
            const immediateChild = rest.split("/")[0] ?? "";
            const immediatePath = prefix ? `${prefix}${immediateChild}` : immediateChild;
            if (!activeChildDirs.has(immediatePath)) {
              delete nextDirs[cachedDir];
            }
          }
          return {
            dirs_by_agent: {
              ...state.dirs_by_agent,
              [agentId]: nextDirs,
            },
            files_by_agent: {
              ...state.files_by_agent,
              [agentId]: mergeDirectoryEntries(nextDirs),
            },
            loading_dirs_by_agent: setLoadingDirectoryFlag(
              state.loading_dirs_by_agent,
              agentId,
              normalizedDir,
              false,
            ),
          };
        });
        return listing.entries;
      })
      .catch((error) => {
        if (workspaceFilesOwnerRevision === ownerRevision) {
          set((state) => ({
            loading_dirs_by_agent: setLoadingDirectoryFlag(
              state.loading_dirs_by_agent,
              agentId,
              normalizedDir,
              false,
            ),
          }));
        }
        throw error;
      })
      .finally(() => {
        if (inflightDirByKey.get(key) === request) {
          inflightDirByKey.delete(key);
        }
      });

    inflightDirByKey.set(key, request);
    return request;
  },

  ensure_root: (agentId) => {
    const existing = get().dirs_by_agent[agentId]?.[""];
    if (existing) {
      return Promise.resolve(get().files_by_agent[agentId] ?? existing.entries);
    }
    return get().load_directory(agentId, "", false);
  },

  reload_loaded_directories: async (agentId) => {
    const cachedDirs = Object.keys(get().dirs_by_agent[agentId] ?? {});
    const targetDirs = cachedDirs.length > 0 ? cachedDirs : [""];
    await Promise.all(
      targetDirs.map((dir) => get().load_directory(agentId, dir, true).catch((err) => {
        if (dir === "") {
          throw err;
        }
        // 已删除的旧子目录允许静默跳过，由根目录刷新自然清理。
        return [];
      })),
    );
    return get().files_by_agent[agentId] ?? [];
  },

  invalidate_directory: (agentId, dir) => {
    const normalizedDir = normalizeDirPath(dir);
    const existingAgentDirs = get().dirs_by_agent[agentId];
    if (!existingAgentDirs || !(normalizedDir in existingAgentDirs)) {
      return;
    }
    // 后台刷新已被展开过的受影响目录，避免清空当前树引起闪烁。
    void get().load_directory(agentId, normalizedDir, true).catch(() => undefined);
  },
}));

/** Auth owner 变化时清空文件快照，并拒绝旧 owner 的迟到读取。 */
export function resetWorkspaceFilesOwnerScope(): void {
  workspaceFilesOwnerRevision += 1;
  requestVersionByAgent.clear();
  inflightEnsureByAgent.clear();
  inflightDirByKey.clear();
  useWorkspaceFilesStore.setState({
    files_by_agent: {},
    dirs_by_agent: {},
    loading_dirs_by_agent: {},
    requested_open_agent_id: null,
  });
}
