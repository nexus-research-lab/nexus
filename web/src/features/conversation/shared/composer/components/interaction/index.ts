/**
 * Composer 人工介入
 *
 * ## 职责
 *
 * - `composer-interaction-model.ts`：按 request 首次出现顺序收敛 DM/Room pending 队列，并区分权限、计划确认和结构化问答。
 * - `composer-interaction-surface.tsx`：pending 期间作为输入壳上方的确认卡内容，一次只处理一个请求，并为结构化问答在顶行最左侧补充当前 Agent 头像（名字放在悬停提示与读屏）和请求队列序号。
 * - `composer-permission-model.ts`：把 runtime 权限建议翻译为 Nexus 规则动作、匹配内容与生效范围提示，不推断或扩张权限规则。
 * - `composer-permission-surface.tsx`：以 Agent、工具、人话摘要、必要参数和单一决策行展示权限/计划；普通拒绝动作复用 `UiButton`，必要密钥与“直接说明做法”输入框复用 `UiInput`（写了做法即按拒绝提交 `feedback` 原话，宿主据此拒绝并让本轮继续），runtime 提供的持久权限建议只通过共享 `UiSplitButton` 进入“允许本次”旁的次级菜单。
 *
 * 人工介入以确认卡叠在常驻输入壳上方，不得替换或隐藏输入壳，以便确认出错时用户仍能输入、排队或停止；也禁止在 DM/Room 消息正文或 Thread 保留第二个操作入口。请求切换使用 `request_id` 重置本地表单、范围菜单和提交保护；禁用、密钥不完整或范围选项消失立即关闭次级菜单，恢复可提交后不自动重开；发送失败必须保留当前请求以便重试，发送成功后由 runtime pending 真相推进下一项。Room 并行请求继续按首次到达顺序排队，每项显示自己的 Agent 头像与名称，并使用 `request_id` 路由回原执行。
 * 结构化问答与权限确认共用 Agent/工具元信息节奏和底部决策行；确认卡是唯一边界，问题与选项不得再叠加 rail、footer card 或逐项阴影。
 * 权限确认默认不得复用完整 ToolBlock 的状态徽标、时间、提示词分区和权限范围平铺；首屏只呈现决策所需信息，低频范围选择收进明确的次级菜单。主动作与菜单触发器的组合几何由 `UiSplitButton` 唯一持有，业务不得再写颜色、边框、圆角、focus 或移动端高度配方；动作名、匹配规则和保存范围必须投影 Nexus runtime 的真实权限体系，禁止复制其它产品的权限文案。
 * 持久权限规则必须原样来自 runtime 的 `suggestions`：有建议时显示相邻下拉并随允许响应回传；没有建议时只能允许本次，禁止 Composer 猜测工具匹配规则或伪造 `localSettings` 更新。
 *
 * 决定按钮的触屏命中区由 `conversation-panel-styles.ts` 的领域配方提供，只显式应用到对应按钮，不从人工介入根容器覆盖后代控件。同步响应异常只释放本地派发保护，保留草稿；错误投影继续由 Conversation transport 拥有。
 *
 * L2 | 父级: features/conversation/shared/composer/components/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/shared/composer/components/index.ts（L2）
 */
export {};
