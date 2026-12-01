/**
 * Agent Session Controller
 *
 * - `use-agent-session-controller.ts` 只装配身份、历史、快照、生命周期和公开会话命令。
 * - `use-agent-session-identity.ts` 管理身份切换、游标归零和当前会话事件判定；组件卸载取消普通页面级 ACK，只保留共享请求租约持有的 Goal owner。
 * - `use-agent-session-snapshots.ts` 管理后台消息缓存与易失会话快照的恢复、持久化；整个 Hook 挂载只归属创建时的 auth owner generation，身份推进后清空后台缓存并拒绝所有迟到恢复或写入，直到新 owner 重新挂载。
 * - `use-agent-session-lifecycle-context.ts` 只组装会话加载函数消费的窄上下文。
 * - 原生 React setter 直接作为状态命令使用，不增加无行为的镜像包装。
 *
 * L2 | 父级: hooks/agent/session/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 hooks/agent/session/index.ts（L2）
 */
export {};
