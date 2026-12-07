"use client";

/**
 * INPUT: 记忆来源（Agent workspace 或项目记忆目录）、owner-scoped Memory 目录和 path-scoped 删除恢复状态。
 * OUTPUT: 目录/正文工作面、具名加载状态、删除确认及持久 Problem / Impact / Recovery；AgentMemoryView 为 Agent 来源的入口。
 *   `catalog="files"` 时目录换成文件列表（文件名、摘要、更新时间），无论宽窄都是「列表 → 点开正文 → 返回」的单栏。
 * POS: Memory 页面装配层；删除结果分类和对账归 Catalog 控制器。
 */
import { useEffect, useMemo } from "react";
import { RefreshCw } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { ConfirmDialog } from "@/shared/ui/dialog/decision/decision-dialog";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import type { Agent } from "@/types/agent/agent";

import { AgentMemoryCatalog } from "./catalog/agent-memory-catalog";
import { MemoryDeletionIssueNotices } from "./catalog/memory-deletion-issue-notice";
import { MemoryFileCatalog } from "./catalog/memory-file-catalog";
import { useMemoryCatalog } from "./catalog/use-memory-catalog";
import { MemoryDocumentPanel } from "./document/memory-document-panel";
import { createAgentMemorySource, type MemorySource } from "./memory-source";
import "./memory-view.css";

type MemoryCatalogController = ReturnType<typeof useMemoryCatalog>;
type MemoryCatalogStyle = "workspace" | "files";

export function AgentMemoryView({ agent }: { agent: Agent }) {
  const source = useMemo(() => createAgentMemorySource(agent.agent_id), [agent.agent_id]);
  return <MemoryView source={source} />;
}

export function MemoryView({ catalog = "workspace", source }: { catalog?: MemoryCatalogStyle; source: MemorySource }) {
  const { t } = useI18n();
  const memory = useMemoryCatalog(
    source,
    t("capability.memory_load_failed"),
    t("capability.memory_delete_failed"),
  );
  const deleteTarget = memory.document.deleteTarget;
  const accessBlocked = Boolean(memory.resource.error?.access);
  const cancelDeleteDocument = memory.document.cancelDeleteDocument;
  useEffect(() => {
    if (accessBlocked) {
      cancelDeleteDocument();
    }
  }, [accessBlocked, cancelDeleteDocument]);
  return (
    <>
      <div
        className="nexus-memory-view flex min-h-0 min-w-0 flex-1 flex-col"
        data-document-open={memory.document.compactDocumentOpen ? "true" : "false"}
        data-layout={catalog}
      >
        <MemoryContent catalog={catalog} memory={memory} source={source} />
      </div>
      <ConfirmDialog
        confirmText={t(memory.document.deleteIntent === "new"
          ? "capability.memory_delete_confirm_new_intent_action"
          : "capability.memory_delete")}
        isOpen={!accessBlocked && deleteTarget !== null}
        message={!accessBlocked && deleteTarget
          ? t(memory.document.deleteIntent === "new"
            ? "capability.memory_delete_confirm_new_intent"
            : "capability.memory_delete_confirm", { name: deleteTarget.title })
          : ""}
        onCancel={cancelDeleteDocument}
        onConfirm={() => {
          if (accessBlocked) {
            cancelDeleteDocument();
            return;
          }
          void memory.document.confirmDeleteDocument();
        }}
        title={t(memory.document.deleteIntent === "new"
          ? "capability.memory_delete_new_intent_title"
          : "capability.memory_delete")}
        variant="danger"
      />
    </>
  );
}

function MemoryContent({
  catalog,
  memory,
  source,
}: {
  catalog: MemoryCatalogStyle;
  memory: MemoryCatalogController;
  source: MemorySource;
}) {
  const { t } = useI18n();
  if (memory.resource.error?.access) {
    return (
      <UiResourceState
        impact={t("state.access_failure_impact")}
        primaryAction={{
          icon: <RefreshCw className="h-3.5 w-3.5" />,
          label: t("state.retry"),
          onClick: () => void memory.resource.refresh(),
        }}
        size="sm"
        state="error"
        title={t("state.permission_title")}
      />
    );
  }
  if (memory.resource.isLoading && !memory.resource.snapshot) {
    return (
      <UiResourceState className="min-h-0 flex-1" size="sm" state="loading"
        title={t("common.loading")} variant="plain" />
    );
  }
  if (memory.resource.error && !memory.resource.snapshot) {
    return (
      <UiResourceState
        impact={t("state.read_failure_impact")}
        primaryAction={{
          icon: <RefreshCw className="h-3.5 w-3.5" />,
          label: t("state.retry"),
          onClick: () => void memory.resource.refresh(),
        }}
        size="sm"
        state="error"
        title={t("capability.memory_load_failed")}
      />
    );
  }
  return (
    <>
      {memory.resource.error ? (
        <UiResourceState
          className="mx-3 mt-3 min-h-0 py-3"
          impact={t("capability.memory_stale_catalog_impact")}
          primaryAction={{
            icon: <RefreshCw className="h-3.5 w-3.5" />,
            label: t("state.retry"),
            onClick: () => void memory.resource.refresh(),
          }}
          role="status"
          size="sm"
          state="error"
          title={t("capability.memory_refresh_failed")}
        />
      ) : null}
      <MemoryDeletionIssueNotices
        action={memory.document.deleteAction}
        commandPath={memory.document.deletingPath}
        issues={memory.document.deleteIssues}
        onBeginNewIntent={memory.document.beginNewDeleteIntent}
        onReconcile={(path) => {
          void memory.document.reconcileDeleteDocument(path);
        }}
        onRetry={memory.document.retryDeleteDocument}
      />
      <div className="nexus-memory-layout min-h-0 min-w-0 flex-1">
        {catalog === "files" ? (
          <MemoryFileCatalog
            maintenance={memory.resource.snapshot?.maintenance ?? null}
            onSelectDocument={memory.document.selectDocument}
            sections={memory.catalog.sections}
            truncated={memory.catalog.truncated}
          />
        ) : (
          <AgentMemoryCatalog
            emptyFilterVisible={memory.catalog.emptyFilterVisible}
            emptyMemoryVisible={memory.catalog.emptyMemoryVisible}
            filter={memory.catalog.filter}
            onFilterChange={memory.catalog.setFilter}
            onQueryChange={memory.catalog.setQuery}
            onSelectDocument={memory.document.selectDocument}
            query={memory.catalog.query}
            sections={memory.catalog.sections}
            truncated={memory.catalog.truncated}
          />
        )}
        <MemoryDocumentPanel
          source={source}
          deleteBusy={Boolean(memory.document.deletingPath)}
          deleting={
            memory.document.deleteAction === "delete"
            && memory.document.deletingPath === memory.document.selectedDocument?.path
          }
          document={memory.document.selectedDocument}
          onBack={memory.document.closeCompactDocument}
          onDelete={() => {
            const selectedPath = memory.document.selectedDocument?.path;
            if (selectedPath) {
              memory.document.requestDeleteDocument(selectedPath);
            }
          }}
          onSaved={memory.resource.refresh}
          onSelectPath={memory.document.selectDocument}
        />
      </div>
    </>
  );
}
