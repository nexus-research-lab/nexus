"use client";

/**
 * INPUT: 启动阶段预载的当前语言目录与用户语言切换。
 * OUTPUT: 稳定的 locale/t/setLocale Context；目标语言目录加载完成后才切换。
 * POS: 语言选择、持久化和参数格式化的唯一 Provider；不保存具体文案。
 */
import {
  ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { I18N_CONTEXT } from "./i18n-context";
import type { I18nContextValue, TranslateParams } from "./i18n-context";
import {
  getLoadedMessageCatalog,
  loadMessageCatalog,
} from "./messages";
import type { Locale } from "./messages";
import { detectInitialLocale, persistLocale } from "./locale-settings";

function formatMessage(template: string, params?: TranslateParams): string {
  if (!params) {
    return template;
  }

  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = params[key];
    if (value === undefined || value === null) {
      return match;
    }
    return String(value);
  });
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setActiveLocale] = useState<Locale>(detectInitialLocale);
  // 启动入口已预载当前语言；未预载的宿主（Gallery、夹具）在首个目录到达前挂起。
  const catalog = getLoadedMessageCatalog(locale) ?? use(loadMessageCatalog(locale));
  const requestedLocaleRef = useRef<Locale>(locale);

  useEffect(() => {
    persistLocale(locale);
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
  }, [locale]);

  // 切换先加载目标目录再提交，避免整棵应用因缺目录挂起；连续切换只采用最后一次请求。
  const setLocale = useCallback((next: Locale) => {
    requestedLocaleRef.current = next;
    if (getLoadedMessageCatalog(next)) {
      setActiveLocale(next);
      return;
    }
    loadMessageCatalog(next).then(
      () => {
        if (requestedLocaleRef.current === next) {
          setActiveLocale(next);
        }
      },
      () => {
        // 目录加载失败时保留当前语言；用户再次选择即重新请求。
      },
    );
  }, []);

  const value = useMemo<I18nContextValue>(() => ({
    locale,
    setLocale,
    t: (key, params) => formatMessage(catalog[key] ?? key, params),
  }), [catalog, locale, setLocale]);

  return (
    <I18N_CONTEXT.Provider value={value}>
      {children}
    </I18N_CONTEXT.Provider>
  );
}
