/**
 * INPUT: 新建项目草稿与用户的目录选择 / 字段编辑。
 * OUTPUT: 目录名默认填入名称（用户改过名称后不再覆盖）、可提交判定与创建载荷的纯函数。
 * POS: 新建表单不变量的唯一来源；状态与提交归 use-project-create-form。
 */
import {
  PROJECT_INSTRUCTIONS_MAX_LENGTH,
  type ProjectCreateInput,
} from "@/types/project/project";

import { getWorkDirBaseName } from "../directory/project-display-model";

export interface ProjectCreateDraft {
  goal: string;
  instructions: string;
  name: string;
  nameEdited: boolean;
  workDir: string;
}

export const EMPTY_PROJECT_CREATE_DRAFT: ProjectCreateDraft = {
  goal: "",
  instructions: "",
  name: "",
  nameEdited: false,
  workDir: "",
};

export function selectProjectWorkDir(draft: ProjectCreateDraft, workDir: string): ProjectCreateDraft {
  return {
    ...draft,
    name: draft.nameEdited ? draft.name : getWorkDirBaseName(workDir),
    workDir,
  };
}

/** 清空名称视为放弃自定义，之后换目录会重新取目录名。 */
export function editProjectName(draft: ProjectCreateDraft, name: string): ProjectCreateDraft {
  return { ...draft, name, nameEdited: name.trim() !== "" };
}

export function canSubmitProjectDraft(draft: ProjectCreateDraft): boolean {
  return draft.workDir.trim() !== ""
    && draft.name.trim() !== ""
    && draft.instructions.length <= PROJECT_INSTRUCTIONS_MAX_LENGTH;
}

export function toProjectCreateInput(draft: ProjectCreateDraft): ProjectCreateInput {
  return {
    goal: draft.goal.trim(),
    instructions: draft.instructions.trim(),
    name: draft.name.trim(),
    work_dir: draft.workDir.trim(),
  };
}
