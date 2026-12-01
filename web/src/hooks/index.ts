/**
 * hooks/
 *
 * 中立 UI Hook 已整体迁至 `shared/lib/react/`，原生剪贴板归 `shared/lib/browser/clipboard.ts`；本目录不再拥有 `ui/` 或旧路径转发层。
 *
 * ## 成员清单
 *
 * - `home/`: 首页文件打开与预载、辅助面板百分比尺寸；鼠标拖动复用中立 `useMouseDrag`，不在业务 Hook 重复注册移动/松开/失焦监听；键盘宽度请求也交给同一有限百分比边界，不新增持久化偏好
 * - `agent/`: Agent 对话控制器与显式 Agent Workspace 的 Markdown/文件动作；公开入口只负责装配，动作、会话、运行态和 WebSocket 传输各自维护内部边界
 * - `capability/`: Provider readiness 等轻量能力门禁；缓存与单飞必须同时绑定 auth owner generation 和实际 runtime，旧 owner promise 不得发布或清除新请求
 * - `conversation/`: 会话内容合并、轮次索引、Session 加载和虚拟列表高度估算
 * - `room-page-controller/`: Room 页面编排；数据资源、纯投影、Room 命令、会话快照和现有 Agent 配置各自管理作用域
 * - `settings/`: 将用户偏好的默认发送策略与 Agent 内核投影为响应式 Hook
 * - `use-initialize-conversations.ts`: 初始化对话列表的 Hook（hydration 控制）
 * - `use-conversation-loader.ts`: 响应式对话加载 Hook
 *
 * - `settings/use-project-permissions-enabled.ts`: 订阅启动配置的项目 ACL 可用性，缺失及 owner 重置默认关闭，侧栏与页面共享同一门禁。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
