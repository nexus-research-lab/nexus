/**
 * DM Chat Panel 视图
 *
 * - `dm-chat-panel-view-model.ts` 定义具体视图模型与空态内容投影；控制器写入、视图读取，两者只依赖该模型文件，不相互导入。
 * - `dm-chat-panel-view.tsx` 只负责面板布局。
 * - DM 有 pending interaction 时，视图把确认组件作为 Composer 输入壳的互斥内容传入；不得追加输入框上方浮层。
 * - 视图不得读取会话 Hook、调用领域 API 或重新推导 Feed 数据。
 * - 视图模型由消费者组件 Props 组成，不维护平行的宽接口。
 * - 嵌入模式只改变外壳可见性，不分叉消息、Tool、流式状态或 Composer 的渲染实现。
 *
 * - DM 任务摘要把 Frame 的精确 `sessionKey` 交给公共 Task Panel 作为 scope，切换会话必须清空旧任务展开态；不以 Agent 相同推断同一会话。
 *
 * L2 | 父级: features/conversation/room/dm/panel/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/room/dm/panel/index.ts（L2）
 */
export {};
