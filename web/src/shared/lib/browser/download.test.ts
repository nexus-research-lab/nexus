// INPUT: 浏览器 Blob 与 URL 下载请求。
// OUTPUT: 临时 anchor 被点击后移除，Blob URL 只在延迟后撤销。
// POS: 共享下载适配的行为回归。
import { afterEach, expect, it, vi } from "vitest";
import { downloadBlob, triggerBrowserDownload } from "./dom-helpers";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("clicks a detached anchor with the requested file name", () => {
  const clicks: Array<{ download: string; href: string; inDocument: boolean }> = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicks.push({ download: this.download, href: this.getAttribute("href") ?? "", inDocument: document.body.contains(this) });
  });
  triggerBrowserDownload("/files/report.md", "report.md");
  expect(clicks).toEqual([{ download: "report.md", href: "/files/report.md", inDocument: true }]);
  expect(document.querySelector("a[download]")).toBeNull();
});

it("keeps a Blob URL alive until the browser has had time to read it", () => {
  vi.useFakeTimers();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:report");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  downloadBlob(new Blob(["# report"]), "report.md");
  expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  expect(revoke).toHaveBeenCalledWith("blob:report");
});
