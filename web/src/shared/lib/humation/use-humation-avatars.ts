// INPUT: 当前视图是否需要 Humation 素材。
// OUTPUT: 素材是否已就绪；需要时触发单飞加载，就绪后重渲染订阅者。
// POS: 头像视图读取 Humation 就绪状态的唯一 React 适配。

import { useEffect, useSyncExternalStore } from "react";

import {
  getLoadedHumationAvatars,
  loadHumationAvatars,
  subscribeHumationAvatars,
} from "./humation-avatar-loader";

function readLoaded(): boolean {
  return getLoadedHumationAvatars() !== null;
}

export function useHumationAvatarsReady(needed: boolean): boolean {
  const ready = useSyncExternalStore(subscribeHumationAvatars, readLoaded, readLoaded);
  useEffect(() => {
    if (needed && !ready) {
      // 失败时头像保持中性占位；下一次需要素材的挂载会重新请求。
      loadHumationAvatars().catch(() => undefined);
    }
  }, [needed, ready]);
  return ready;
}
