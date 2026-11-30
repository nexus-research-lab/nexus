// INPUT: 无。
// OUTPUT: 测试断言使用的完整中英文翻译目录。
// POS: 仅供测试静态读取；生产代码通过 `messages.ts` 按需加载目录，不得导入本文件。
import { enMessages } from "./catalog/en";
import { zhMessages } from "./catalog/zh";
import type { Locale, MessageCatalog } from "./messages";

export const MESSAGES: Record<Locale, MessageCatalog> = {
  zh: zhMessages,
  en: enMessages,
};
