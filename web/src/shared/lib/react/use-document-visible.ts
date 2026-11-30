// INPUT: 浏览器文档可见性。
// OUTPUT: 当前文档是否可见；隐藏/恢复时重渲染订阅者，没有 document 时视为可见。
// POS: 装饰动画与媒体按页面可见性暂停的唯一 React 适配；不调度业务读取。
import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

function readVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

export function useDocumentVisible(): boolean {
  return useSyncExternalStore(subscribe, readVisible, () => true);
}
