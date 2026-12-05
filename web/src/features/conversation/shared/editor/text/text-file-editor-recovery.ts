// INPUT: exact Agent/path live 文件事实与已读取 revision。
// OUTPUT: 保存问题类型与实时更新的无副作用决策（委托 entities/document 共享模型）。
// POS: 通用文本编辑器可靠性纯模型；不发请求、不自动重放写入。
import {
  resolveLiveFileUpdateIntent,
  type RevisionDocumentSaveIssue,
} from "@/entities/document/revision-document-model";

export type TextFileSaveIssue = RevisionDocumentSaveIssue;
export const resolveTextFileLiveUpdateIntent = resolveLiveFileUpdateIntent;
