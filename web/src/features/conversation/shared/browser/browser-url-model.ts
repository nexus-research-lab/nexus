// INPUT: 用户输入的原始地址字符串或导航状态中的 URL 与页面标题。
// OUTPUT: 安全归一化后的 http/https URL、本地回环判定、标签标题与常用本地预览快捷项。
// POS: 工作台浏览器纯函数模型，隔离协议安全校验与显示派生逻辑。

export interface BrowserQuickTarget {
  label: string;
  url: string;
}

export const WORKBENCH_BROWSER_QUICK_TARGETS: readonly BrowserQuickTarget[] = [
  { label: "localhost:3000", url: "http://localhost:3000" },
  { label: "localhost:5173", url: "http://localhost:5173" },
  { label: "localhost:8010", url: "http://localhost:8010" },
  { label: "localhost:8080", url: "http://localhost:8080" },
];

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * 归一化浏览器地址栏输入，仅允许 http/https 协议；
 * 显式拒绝 javascript: / file: / data: / blob: 等非网络协议与非法地址。
 */
export function normalizeBrowserUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return null;
  }

  let candidate = trimmed;
  if (/^:\d+(?:\/.*)?$/.test(trimmed)) {
    candidate = `http://localhost${trimmed}`;
  } else if (/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/.*)?$/i.test(trimmed)) {
    candidate = `http://${trimmed}`;
  } else if (!/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/.*)?$/i.test(trimmed)) {
      return null;
    }
    candidate = `https://${trimmed}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.hostname) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/** 判断 URL 是否指向本机回环开发服务器。 */
export function isLoopbackUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** 根据页面标题或 URL 生成简洁的标签标题。 */
export function deriveBrowserTabTitle(url: string, documentTitle?: string | null): string {
  const trimmedTitle = documentTitle?.trim();
  if (trimmedTitle) {
    return trimmedTitle;
  }
  try {
    const parsed = new URL(url);
    return parsed.host || url;
  } catch {
    return url;
  }
}
