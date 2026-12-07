// INPUT: Project file-style memory catalog sections and maintenance status snapshots.
// OUTPUT: Regression coverage for rendering last consolidation time, outcome summary, failure notice, and never-run state.
// POS: Project memory catalog status presentation test.

import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { I18N_CONTEXT } from "@/shared/i18n/i18n-context";
import { MESSAGES } from "@/shared/i18n/messages.test-support";
import type { MemoryMaintenanceStatus, MemorySnapshot } from "@/types/memory/memory";

import { projectMemoryCatalog } from "./memory-catalog-model";
import { MemoryFileCatalog } from "./memory-file-catalog";

const baseSnapshot: MemorySnapshot = {
  layout: "topic",
  truncated: false,
  index: {
    kind: "index",
    indexed: true,
    modified_at: "2026-12-07T09:00:00Z",
    path: "MEMORY.md",
    size: 42,
    title: "MEMORY.md",
  },
  documents: [
    {
      kind: "topic",
      indexed: true,
      modified_at: "2026-12-07T09:00:00Z",
      path: "memory/billing.md",
      size: 64,
      title: "billing.md",
      description: "Billing v2 migration conventions",
      type: "project",
    },
  ],
};

function renderCatalog(maintenance: MemoryMaintenanceStatus | null) {
  const projected = projectMemoryCatalog(baseSnapshot, "", "all", "");
  return render(
    <I18N_CONTEXT.Provider
      value={{
        locale: "en",
        setLocale: vi.fn(),
        t: (key, params) => {
          let message = MESSAGES.en[key];
          if (params) {
            for (const [name, value] of Object.entries(params)) {
              message = message.replace(`{${name}}`, String(value));
            }
          }
          return message;
        },
      }}
    >
      <MemoryFileCatalog
        maintenance={maintenance}
        onSelectDocument={vi.fn()}
        sections={projected.sections}
        truncated={projected.truncated}
      />
    </I18N_CONTEXT.Provider>,
  );
}

it("renders not-run-yet state when consolidation has never completed", () => {
  renderCatalog(null);
  expect(screen.getByText("Last consolidation")).toBeTruthy();
  expect(screen.getByText("Not run yet")).toBeTruthy();
});

it("renders last completed consolidation time, updated file count, and summary", () => {
  renderCatalog({
    last_run_at: "2026-12-07T09:30:00Z",
    status: "completed",
    summary: "Merged billing v2 API decisions into billing.md.",
    written_paths: ["memory/billing.md", "MEMORY.md"],
  });
  expect(screen.getByText(/Completed · 2 files updated/)).toBeTruthy();
  expect(screen.getByText("Merged billing v2 API decisions into billing.md.")).toBeTruthy();
});

it("renders failure status with a retry hint instead of the raw error when the last consolidation failed", () => {
  renderCatalog({
    last_run_at: "2026-12-07T09:45:00Z",
    reason: "execution_failed",
    status: "failed",
  });
  expect(screen.getByText(/Failed/)).toBeTruthy();
  expect(screen.getByText("The consolidation run failed. It will retry on the next check.")).toBeTruthy();
  expect(screen.queryByText("execution_failed")).toBeNull();
});
