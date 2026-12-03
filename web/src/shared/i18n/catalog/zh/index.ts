/**
 * 中文翻译目录
 *
 * - 本目录是翻译键的类型真相源。
 * - `index.ts` 只按稳定顺序装配分片并导出 `TranslationKey`。
 *
 * L2 | 父级: shared/i18n/catalog/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 shared/i18n/catalog/index.ts（L2）
 */
import { zhCoreMessages } from "./core";
import { zhNavigationMessages } from "./navigation";
import { zhCapabilityMessages } from "./capability";
import { zhSettingsMessages } from "./settings";
import { zhConversationMessages } from "./conversation";
import { zhAgentMessages } from "./agent";
import { zhProjectMessages } from "./project";

export const zhMessages = {
  ...zhCoreMessages,
  ...zhNavigationMessages,
  ...zhCapabilityMessages,
  ...zhSettingsMessages,
  ...zhConversationMessages,
  ...zhAgentMessages,
  ...zhProjectMessages,
} as const;

export type TranslationKey = keyof typeof zhMessages;
