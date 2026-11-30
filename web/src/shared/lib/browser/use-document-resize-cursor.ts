// INPUT: 调用方当前是否处于分栏调整热区或拖动中。
// OUTPUT: 在根节点写入 data-resize-cursor，让全局样式把整页光标锁为 col-resize。
// POS: 分栏光标的唯一全局 owner；多个调用方按引用计数共享，最后一个释放时撤销。

import { useEffect } from "react";

const ATTRIBUTE = "data-resize-cursor";
let holders = 0;

/**
 * 拖动时指针会离开分隔条/面板并越过按钮、输入框等自带光标的元素；
 * 只在局部元素上声明 cursor 会被子元素覆盖，捕获后的 WebKit 也按命中元素取光标。
 */
export function useDocumentResizeCursor(active: boolean) {
  useEffect(() => {
    if (!active || typeof document === "undefined") return;
    holders += 1;
    document.documentElement.setAttribute(ATTRIBUTE, "col-resize");
    return () => {
      holders -= 1;
      if (holders === 0) document.documentElement.removeAttribute(ATTRIBUTE);
    };
  }, [active]);
}
