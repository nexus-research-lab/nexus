/**
 * hooks/agent/transport/
 *
 * 负责 WebSocket 连接、信封校验、事件路由和流式缓冲。`handlers/` 按消息、权限、重同步、Session 与作用域事件分域；业务处理器通过 `AgentEventContext` 的小接口访问其他层。完整 `message` 快照提交前必须同步 flush 同一连接已排队的 stream patch，维持 WebSocket 到达顺序；每次 flush 捕获最新活动 `session_key` 并作精确匹配，消息状态真正提交时还必须确认会话没有再次切换，禁止旧 RAF patch 越过会话切换或新快照。
 *
 * 未知事件保持忽略，以允许后端先发布不影响旧前端的新事件；非法信封必须记录警告。
 * 生成协议中的 `data` 保持 `unknown`，由事件所有者校验必需字段后再进入运行态。
 * 事件分发器保持稳定的 Socket 回调，并通过 ref 读取当前会话上下文。
 * 传输租约方法直接复用底层稳定回调，不在返回对象内重新包装，否则停止命令会随每次渲染变化，触发在线 Room 控制状态的父子更新循环。
 * `command_catalog` 事件是后端按版本化内置清单、当前 Agent runtime 和 session 作用域推送的完整合成快照；前端只校验作用域、generation 和状态顺序后替换当前目录，不发送目录查询或 runtime 初始化控制消息。切换 session 时由上层清空旧目录。
 * 每个事件类型只能属于一个处理器映射，重复注册必须在路由表创建时失败。
 * 流式载荷只按 `requestAnimationFrame` 合并同一可见帧；合并后的消息写入保持普通优先级，禁止再包 `startTransition` 延迟中间进度。同帧 `message_start + content delta` 的首个 text/thinking 必须先以本地 reveal 标记提交，下一 RAF 再清标记；完整 snapshot 同任务到达时沿用同一边界。
 * WebSocket 首次 `onerror` 只是传输恢复信号，不得创建终态会话故障；只有五次有界退避失败后才进入 unavailable。真实重连必须先重放 Session binding，再执行 durable Session reload/reconcile；客户端不重发用户消息或工具调用。
 * Room 权威活动快照携带捕获时的 `snapshot_room_seq`；前端必须在应用快照前推进 Room 游标，并丢弃小于等于该栅栏的迟到/重放事件，否则空快照收口的 execution 会被旧事件复活。
 * 页面隐藏（窗口最小化、WebView 挂起）超过 5 秒后恢复可见时，在已连接的 socket 上重发 `subscribe_room`（带当前 Room 游标）换取权威快照与 durable 回放；后端订阅按 sender 幂等，不重发任何业务命令。
 *
 * L2 | 父级: hooks/agent/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 hooks/agent/index.ts（L2）
 */
export {};
