/**
 * auth/
 *
 * - 恢复窗口焦点时重新读取身份，让其他设备上的组织移交、退出与解散反映到当前窗口；同一 owner 的组织变化不重置本地缓存，只由 Team 组织作用域清理在线资源。焦点重读是后台校验：距上次读取不足 15s 时跳过，不切换 loading，等价快照保留原对象，避免频繁切窗时重渲染全部认证消费者。
 *
 * ## 职责
 *
 * - `auth-provider.tsx` 编排登录状态、登录/登出命令与用户作用域切换后的运行时配置刷新；generation 推进后必须在任何后续 await 前同步撤下旧 owner 页面，避免仍挂载表单用新代次提交旧 draft/ID。
 * - `auth-status-bootstrap.ts` 以 auth owner generation 对 `auth/status` 完整受理流程单飞；旧代次请求不能被新代次复用，旧 promise 的 finally 也不能清除新请求。
 * - `auth-owner-scope.ts` 在认证状态发布前先摘除并断开旧 owner 的共享 WebSocket，再清空无法证明属于当前 owner 的 Home/Agent 目录、会话元数据/易失正文、Room 导航、侧栏未读、workspace 文件/实时内容和 Composer 草稿/历史；易失正文和可选 Agent 创建 request ID 的浏览器 key 额外绑定稳定 owner scope，新 owner 不得认领。同 owner 再登录可用该 ID 查询服务端回执；本地存储不是创建正确性或可用性边界。同 owner 通过独立 marker 继续复用既有状态，登出、跨 owner 与跨标签页身份变化必须先清空内存再重新读取，旧 owner 的迟到目录/Agent/workspace 请求、临时消息和草稿恢复不得回写。
 * - `shared/auth/auth-owner-generation.ts` 只维护进程内 owner 代次；scope reset 在清空前推进代次，已挂载的 WebSocket、Room snapshot 与目录对账回调必须先通过该 fence，不能在 React cleanup 前回填旧数据；清理完成后发布新代次，使未卸载页面重新 acquire 一条新 owner 握手。
 * - 无状态 Context 与消费 Hook 留在 `shared/auth/auth-context.ts`，供 Feature 直接读取。
 * - owner ID/用户名优先级、本地回退与 marker 格式只由 `shared/auth/auth-owner-identity.ts` 投影。此处继续独占存储、generation 推进和完整 reset 事务；业务只读身份投影不得导入本应用生命周期模块。
 * - `auth-owner-scope.ts` 在身份受理后向 Room 导航 Store 注入 owner 绑定和校验；导航快照与 owner 同条持久化，旧 owner 不能通过失效事件认领新快照。`auth-provider.tsx` 将同 owner 的导航存储信号交给 Store 读取当前值，不直接采用事件里的旧 payload。
 *
 * 认证副作用属于应用装配层；`shared/` 不得持有运行时配置请求或用户切换事务。
 * owner generation 只丢弃旧回调，不进入持久化、网络协议、路由、缓存 key 或业务身份，也不得触发额外读取。
 *
 * - Auth Provider回归覆盖先撤下旧owner再等待配置、同owner读取失败保留已有快照；不改登录/登出或自动重试协议。
 *
 * L2 | 父级: app/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 app/index.ts（L2）
 */
export {};
