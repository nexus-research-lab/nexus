/**
 * 英文翻译目录
 *
 * - 每个英文分片必须通过 `MessageSegment` 精确覆盖对应中文分片。
 * - `index.ts` 只装配已验证分片，不补运行时兜底键。
 *
 * L2 | 父级: shared/i18n/catalog/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 shared/i18n/catalog/index.ts（L2）
 */
import type { TranslationKey } from "../zh";
import { enCoreMessages } from "./core";
import { enNavigationMessages } from "./navigation";
import { enCapabilityMessages } from "./capability";
import { enSettingsMessages } from "./settings";
import { enConversationMessages } from "./conversation";
import { enAgentMessages } from "./agent";
import { enProjectMessages } from "./project";

export const enMessages = {
  ...enCoreMessages,
  ...enNavigationMessages,
  ...enCapabilityMessages,
  ...enSettingsMessages,
  ...enConversationMessages,
  ...enAgentMessages,
  ...enProjectMessages,
} satisfies Record<TranslationKey, string>;
