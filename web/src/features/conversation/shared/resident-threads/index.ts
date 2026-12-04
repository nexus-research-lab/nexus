/**
 * 常驻线程（后台任务）资源与投影
 *
 * 主窗口与项目协调者都能把一件独立的事交给后台线程；界面统一称「任务」。
 *
 * - `resident-threads-resource.ts`：按作用域（main / project:{id}）共享的列表快照。首个订阅者读取，`resource_changed{resource: "threads", scope, project_id}` 推送触发单飞重读（在途再失效只补读一次），不轮询；面板隐藏时不读推送、重新可见时补读；owner 代次推进时清空全部作用域并丢弃旧响应。收尾命令成功后直接把服务端返回的视图写回快照。
 * - `resident-thread-model.ts`：作用域键、推送命中、状态文案、按日期分组、回复首句、入口圆点（等你回复优先于进行中）与 `thread.*` 错误文案键的唯一映射。
 * - `thread-status-icon.tsx`：任务状态图标（等你回复品牌蓝半圆、进行中转动的成功绿圈、有结果成功绿点圈，其余中性），列表、详情顶栏与流内任务卡共用。
 * - `thread-reference.tsx`：主窗口流内任务卡（`start_thread` 工具调用的产品载体）：状态图标、标题与实时状态，点开右侧任务详情。
 *
 * 任务面板与详情视图在 `room/resident-threads/`；主窗口顶栏入口与侧栏 Nexus 行的状态圆点读同一快照。
 *
 * L2 | 父级: features/conversation/shared/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/shared/index.ts（L2）
 */
export {};
