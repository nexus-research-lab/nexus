/**
 * INPUT: 路由 projectId、owner 代次与项目读取接口。
 * OUTPUT: 绑定 projectId 的权威项目快照、读取状态、重读与写命令结果的提交；换项目或换 owner 时清空，旧响应一律丢弃。
 * POS: 项目详情页资源；不读共享目录，写命令成功后经 replace 提交同一项目的新版本。
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { getProjectApi } from "@/lib/api/project/project-api";
import {
  captureAuthOwnerScopeGeneration,
  isAuthOwnerScopeGenerationCurrent,
  subscribeAuthOwnerScopeGeneration,
} from "@/shared/auth/auth-owner-generation";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { Project } from "@/types/project/project";

import { getProjectErrorKey } from "../directory/project-display-model";

interface ProjectDetailState {
  errorKey: TranslationKey | null;
  loading: boolean;
  project: Project | null;
  scope: string;
}

export function useProjectDetail(projectId: string) {
  const ownerGeneration = useSyncExternalStore(
    subscribeAuthOwnerScopeGeneration,
    captureAuthOwnerScopeGeneration,
    captureAuthOwnerScopeGeneration,
  );
  const scope = `${ownerGeneration}\0${projectId}`;
  const [state, setState] = useState<ProjectDetailState>(() => emptyState(scope));
  const requestRef = useRef(0);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

  const reload = useCallback(async () => {
    const id = ++requestRef.current;
    const requestScope = scope;
    const isCurrent = () => (
      id === requestRef.current
      && scopeRef.current === requestScope
      && isAuthOwnerScopeGenerationCurrent(ownerGeneration)
    );
    setState((current) => current.scope === requestScope
      ? { ...current, errorKey: null, loading: true }
      : { ...emptyState(requestScope), loading: true });
    try {
      const project = await getProjectApi(projectId);
      if (isCurrent()) setState({ errorKey: null, loading: false, project, scope: requestScope });
    } catch (error) {
      if (!isCurrent()) return;
      setState((current) => ({
        ...current,
        errorKey: getProjectErrorKey(error, "project.detail_failed"),
        loading: false,
      }));
    }
  }, [ownerGeneration, projectId, scope]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** 只接受当前作用域内同一项目、且不比已有版本旧的结果。 */
  const replace = useCallback((project: Project) => {
    requestRef.current += 1;
    setState((current) => (
      current.scope === scopeRef.current
      && project.project_id === projectId
      && (!current.project || project.revision >= current.project.revision)
        ? { errorKey: null, loading: false, project, scope: current.scope }
        : current
    ));
  }, [projectId]);

  const current = state.scope === scope ? state : emptyState(scope);
  return {
    errorKey: current.errorKey,
    loading: current.loading || (state.scope !== scope),
    project: current.project,
    reload,
    replace,
  };
}

function emptyState(scope: string): ProjectDetailState {
  return { errorKey: null, loading: true, project: null, scope };
}
