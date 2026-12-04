// INPUT: 浏览器原生键盘事件、sessionStorage、下载目标/Blob 与 DOM 焦点范围。
// OUTPUT: 输入法事件判定、标签页一次性哨兵、临时 anchor 下载与有序可 Tab 焦点目录。
// POS: 中立浏览器与 DOM 工具原语；不持有业务状态、鉴权、模态栈或快捷键提交命令。

/** 判断按键事件是否属于输入法候选合成阶段（含兼容 229 键码）。 */
export function isImeKeyboardEvent(event: {
  isComposing?: boolean;
  key?: string;
  keyCode?: number;
  which?: number;
}): boolean {
  return Boolean(event.isComposing || event.key === "Process" || event.keyCode === 229 || event.which === 229);
}

/** 当前标签页会话内首次领取返回 true；已领取或存储不可用返回 false。 */
export function claimSessionOnce(key: string): boolean {
  try {
    if (window.sessionStorage.getItem(key) === "1") return false;
    window.sessionStorage.setItem(key, "1");
    return true;
  } catch {
    return false;
  }
}

const BLOB_URL_REVOKE_DELAY_MS = 60_000;

export function triggerBrowserDownload(href: string, fileName: string): void {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = fileName;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  triggerBrowserDownload(objectUrl, fileName);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), BLOB_URL_REVOKE_DELAY_MS);
}

const FOCUSABLE_SELECTOR = "a[href], button, textarea, input, select, [tabindex]";

export function getTabbableElements(root: HTMLElement): HTMLElement[] {
  const elements = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.tabIndex < 0 || element.matches(":disabled")
      || element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(element);
    return style.visibility !== "hidden" && style.display !== "none" && element.getClientRects().length > 0;
  });
  return elements.filter((element) => {
    if (!(element instanceof HTMLInputElement) || element.type !== "radio" || !element.name) return true;
    const group = elements.filter((candidate): candidate is HTMLInputElement => (
      candidate instanceof HTMLInputElement && candidate.type === "radio"
      && candidate.name === element.name && candidate.form === element.form
    ));
    return element === (group.find((radio) => radio.checked) ?? group[0]);
  }).sort((a, b) => (a.tabIndex || Infinity) - (b.tabIndex || Infinity));
}
