/**
 * INPUT: 项目列表接口（含已归档）、本页写命令返回的权威项目、owner 切换与 React 订阅生命周期。
 * OUTPUT: 侧栏与列表页共用的项目目录快照；首个订阅触发读取，写命令就地 upsert / remove，跨 owner 立即清空。
 * POS: 项目目录唯一共享资源；详情页按 projectId 自行读取权威值，不依赖这里的列表。
 */
import { useSyncExternalStore } from "react";

import { listProjectsApi } from "@/lib/api/project/project-api";
import {
  captureAuthOwnerScopeGeneration,
  isAuthOwnerScopeGenerationCurrent,
} from "@/shared/auth/auth-owner-generation";
import type { Project } from "@/types/project/project";

export interface ProjectDirectorySnapshot {
  error: boolean;
  loaded: boolean;
  loading: boolean;
  projects: readonly Project[];
}

const EMPTY_SNAPSHOT: ProjectDirectorySnapshot = {
  error: false,
  loaded: false,
  loading: false,
  projects: [],
};

const listeners = new Set<() => void>();
let snapshot = EMPTY_SNAPSHOT;
let requestId = 0;

export function useProjectDirectory(): ProjectDirectorySnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** 读取完整目录；后发请求与 owner 切换都会让旧结果失效。 */
export async function refreshProjectDirectory(): Promise<void> {
  const id = ++requestId;
  const generation = captureAuthOwnerScopeGeneration();
  publish({ ...snapshot, loading: true });
  try {
    const projects = await listProjectsApi(true);
    if (id !== requestId || !isAuthOwnerScopeGenerationCurrent(generation)) return;
    publish({ error: false, loaded: true, loading: false, projects: sortProjects(projects) });
  } catch {
    if (id !== requestId || !isAuthOwnerScopeGenerationCurrent(generation)) return;
    publish({ ...snapshot, error: true, loading: false });
  }
}

/** 写命令成功后提交权威项目；在途列表可能早于这次写入，作废后重读。 */
export function upsertProjectInDirectory(project: Project): void {
  applyLocalChange((projects) => [
    project,
    ...projects.filter((item) => item.project_id !== project.project_id),
  ]);
}

export function removeProjectFromDirectory(projectId: string): void {
  applyLocalChange((projects) => projects.filter((item) => item.project_id !== projectId));
}

/** owner 切换时清空并作废在途读取；仍有订阅者时在新身份下重读。 */
export function resetProjectDirectoryOwnerScope(reload: boolean): void {
  requestId += 1;
  publish(EMPTY_SNAPSHOT);
  if (reload && listeners.size > 0) {
    void refreshProjectDirectory();
  }
}

function applyLocalChange(change: (projects: readonly Project[]) => Project[]): void {
  const stale = snapshot.loading;
  requestId += 1;
  publish({ ...snapshot, loading: false, projects: sortProjects(change(snapshot.projects)) });
  if (stale) {
    void refreshProjectDirectory();
  }
}

function sortProjects(projects: readonly Project[]): Project[] {
  return [...projects].sort((left, right) => right.updated_at.localeCompare(left.updated_at));
}

function getSnapshot(): ProjectDirectorySnapshot {
  return snapshot;
}

function publish(next: ProjectDirectorySnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && !snapshot.loaded && !snapshot.loading) {
    void refreshProjectDirectory();
  }
  return () => {
    listeners.delete(listener);
  };
}
