/**
 * API 客户端
 *
 * - 根目录只保留共享目录 bootstrap 客户端（`launcher-api.ts`，路径沿用 `/launcher/bootstrap`）和领域目录，不提供聚合出口。
 * - `core/` 按请求准备、响应投影、错误类型、鉴权事件和协议时间转换拆分 HTTP 传输阶段。
 * - `agent/` 负责 Agent、workspace、私域和记忆快照接口；大型 workspace 文本复用下载路由的 HTTP Range，浏览器下载不转成内存 Blob。
 * - `account/` 负责登录、个人账户和订阅运营接口。
 * - `capability/` 负责技能、连接器、频道和定时任务接口。
 * - `conversation/` 负责 Session、DM Echo 覆盖、Room、Goal 和子智能体任务接口。
 * - `project/` 负责 Project、附加文件、候选工作目录、工作目录浏览与项目记忆接口。
 * - `settings/` 负责用户偏好、Provider、runtime、Browser 状态、全局 Echo 开关和系统版本接口。
 *
 * 消费者直接导入职责文件；内部重组不保留旧路径转发层。
 *
 * L2 | 父级: lib/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 lib/index.ts（L2）
 */
export {};
