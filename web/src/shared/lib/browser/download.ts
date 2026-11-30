// INPUT: 调用方已经取得的下载地址或 Blob，以及用户可见文件名。
// OUTPUT: 通过临时 anchor 触发浏览器下载；Blob URL 延迟撤销，避免浏览器在开始读取前失效。
// POS: 共享浏览器下载适配，不拥有请求、鉴权、桌面 reveal 或文件名清洗规则。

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
