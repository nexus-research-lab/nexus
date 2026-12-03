// INPUT: 新建项目草稿纯函数。
// OUTPUT: 目录名默认填名称、改过的名称不被覆盖、无目录不可提交。
// POS: 新建表单不变量测试。
import { expect, it } from "vitest";

import {
  canSubmitProjectDraft,
  editProjectName,
  EMPTY_PROJECT_CREATE_DRAFT,
  selectProjectWorkDir,
} from "./project-create-form-model";

it("fills the name from the folder until the user edits it", () => {
  const picked = selectProjectWorkDir(EMPTY_PROJECT_CREATE_DRAFT, "/home/me/.projects/alpha/");
  expect(picked.name).toBe("alpha");
  const renamed = editProjectName(picked, "Launch");
  expect(selectProjectWorkDir(renamed, "C:\\work\\beta").name).toBe("Launch");
  expect(selectProjectWorkDir(editProjectName(renamed, ""), "C:\\work\\beta").name).toBe("beta");
});

it("cannot submit without a folder or a name", () => {
  expect(canSubmitProjectDraft({ ...EMPTY_PROJECT_CREATE_DRAFT, name: "x" })).toBe(false);
  const picked = selectProjectWorkDir(EMPTY_PROJECT_CREATE_DRAFT, "/srv/alpha");
  expect(canSubmitProjectDraft(picked)).toBe(true);
  expect(canSubmitProjectDraft(editProjectName(picked, "  "))).toBe(false);
});
