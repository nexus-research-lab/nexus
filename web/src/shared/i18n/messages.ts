// INPUT: 界面语言。
// OUTPUT: Locale/翻译键类型，以及按语言单飞加载、加载后同步读取的完整翻译目录。
// POS: 翻译目录进入首包之外的唯一边界；启动阶段预载当前语言，其余语言在切换时才加载。
import type { TranslationKey } from "./catalog/zh";
import type { Locale } from "./locale-settings";

export type { Locale } from "./locale-settings";
export type { TranslationKey } from "./catalog/zh";

export { DEFAULT_LOCALE, LOCALE_STORAGE_KEY } from "./locale-settings";

export type MessageCatalog = Readonly<Record<TranslationKey, string>>;

const CATALOG_IMPORTERS: Record<Locale, () => Promise<MessageCatalog>> = {
  zh: () => import("./catalog/zh").then((module) => module.zhMessages),
  en: () => import("./catalog/en").then((module) => module.enMessages),
};

const loadedCatalogs: Partial<Record<Locale, MessageCatalog>> = {};
const pendingCatalogs: Partial<Record<Locale, Promise<MessageCatalog>>> = {};

export function getLoadedMessageCatalog(locale: Locale): MessageCatalog | null {
  return loadedCatalogs[locale] ?? null;
}

export function loadMessageCatalog(locale: Locale): Promise<MessageCatalog> {
  const loaded = loadedCatalogs[locale];
  if (loaded) {
    return Promise.resolve(loaded);
  }
  pendingCatalogs[locale] ??= CATALOG_IMPORTERS[locale]().then(
    (catalog) => {
      loadedCatalogs[locale] = catalog;
      return catalog;
    },
    (error: unknown) => {
      // 分块失败后允许下一次切换或渲染重新请求。
      delete pendingCatalogs[locale];
      throw error;
    },
  );
  return pendingCatalogs[locale];
}
