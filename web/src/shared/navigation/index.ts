/**
 * shared/navigation/
 *
 * `route-paths.ts` 是 App、Page 和 Feature 共用的唯一无运行态路由合同，拥有路径模板、资源身份编码以及内部 Conversation/外部 Session 的 canonical 路由投影。
 *
 * 它不读取 Store、登录态或浏览器位置，不执行导航，不挂载页面。路由匹配与 Provider 仍归 App，当前资源选择与导航动作仍归消费方；禁止恢复 App 路径转发壳或在业务页复制编码规则。
 *
 * `external-session-conversation-id.ts` 是外部会话 `external-session:<session_key>` conversation_id 编码、解码与判定的唯一所有者；它不解析 session_key 结构，外部通道别名与会话投影仍归 `lib/conversation/external-session.ts`。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
