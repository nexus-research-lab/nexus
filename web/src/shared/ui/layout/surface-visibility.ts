// INPUT: 父级面板/标签可见性与浏览器 document.visibilityState。
// OUTPUT: 向下组合的可见性上下文，供高开销嵌入视口（HTML/浏览器 iframe）在隐藏时挂起或卸载。
// POS: 通用布局可见性原语；只表达可见态，不介入任何业务状态或网络加载。
"use client";

import {
  createContext,
  createElement,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";

const SurfaceVisibilityContext = createContext(true);

function subscribeDocumentVisibility(onStoreChange: () => void): () => void {
  if (typeof document === "undefined") {
    return () => undefined;
  }
  document.addEventListener("visibilitychange", onStoreChange);
  return () => {
    document.removeEventListener("visibilitychange", onStoreChange);
  };
}

function getDocumentVisibleSnapshot(): boolean {
  if (typeof document === "undefined") {
    return true;
  }
  return document.visibilityState !== "hidden";
}

function getDocumentVisibleServerSnapshot(): boolean {
  return true;
}

export function SurfaceVisibilityProvider({
  children,
  visible,
}: {
  children: ReactNode;
  visible: boolean;
}) {
  const parentVisible = useContext(SurfaceVisibilityContext);
  return createElement(
    SurfaceVisibilityContext.Provider,
    { value: parentVisible && visible },
    children,
  );
}

/** 返回当前面板是否真正处于前台可见（同时要求祖先面板可见且宿主文档未隐藏）。 */
export function useSurfaceVisible(): boolean {
  const surfaceVisible = useContext(SurfaceVisibilityContext);
  const documentVisible = useSyncExternalStore(
    subscribeDocumentVisibility,
    getDocumentVisibleSnapshot,
    getDocumentVisibleServerSnapshot,
  );
  return surfaceVisible && documentVisible;
}
