// INPUT: 调用方拼好的、足以区分恢复场景的 sessionStorage 键。
// OUTPUT: 当前标签页会话内首次领取返回 true；已领取或存储不可用返回 false。
// POS: 自动重载等一次性恢复动作的共享哨兵；存储不可用时拒绝动作，避免无法证明上限的循环。

export function claimSessionOnce(key: string): boolean {
  try {
    if (window.sessionStorage.getItem(key) === "1") return false;
    window.sessionStorage.setItem(key, "1");
    return true;
  } catch {
    return false;
  }
}
