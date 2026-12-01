/**
 * 应用导航域
 *
 * 本目录负责应用壳层导航编排；业务目录内容由各 Feature 提供，通用视觉原语保留在 `shared/ui/`。
 *
 * - `sidebar/` 管理宽侧栏的路由、Store、通知、调整尺寸和折叠/展开装配。
 * - `conversation-tabs/` 拥有 Room 会话标签的打开集合、切换、新建、关闭、最终替换和固定偏好，向共享标签视图投影受控事实与命令。
 * - 新建和历史选择追加精确目标，关闭只移除精确目标；当前列表缺项只影响展示，不能据此回写整份打开集合。持久化合并规则见前端工程规范。
 * - `direct-room/` 负责 Agent 私聊目标解析、失效 Agent 恢复和 Conversation 路由生成。
 * - 导航 Feature 可以组合业务入口，但视图不得直接请求 API 或修改跨域状态。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
