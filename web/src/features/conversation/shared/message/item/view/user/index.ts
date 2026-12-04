/**
 * User 消息视图
 *
 * 真人作者与 Agent 作者头像统一复用 `ui/message-avatar.tsx` 的 `MessageAuthorAvatar`；普通/紧凑尺寸、圆角和图片失败恢复由该入口拥有，真人气泡与身份方向不变。
 *
 * - `alignment` 统一控制真人消息的身份、气泡与尾部动作方向，默认右侧保持本地行为；在线页面按已验证的远程账号 ID 指定本人右侧、其他真人左侧，不按 role 或昵称推断本人。
 *
 * - `message-user-section.tsx`: 选择阅读态或编辑态并装配子视图；在线其他真人可传入 `author` 显示头像与姓名，正文、气泡、时间、折叠与复制仍走同一组件，本人默认不重复身份。
 * - `user-message-model.ts`: 只投影正文、Goal/引导标记、时间和可用动作；不返回样式。`message-user-section.tsx` 从上级 `message-reading-layout.ts` 选择布局，子视图仅接收自己的内容/头部 class。折叠阈值与测量规则也由阅读布局持有。
 * - `user-message-header.tsx`: 使用 App Typography 渲染消息下方的时间/引导标记，重跑、编辑、复制进共享 `MessageHoverToolbar`；复制成功只使用 Button 的短暂 `success` tone，不重复显示用户昵称或头像。
 * - `user-message-content.tsx`: 组合正文和附件，为消息开头的通用 Slash 指令开启共享命令标签；超高正文按真实排版高度折叠，并复用时间线滚动锚点完成展开与收起。
 * - `use-user-message-editor.ts`: 管理编辑草稿、聚焦、高度和提交状态。
 * - `user-message-editor.tsx`: 原位编辑纯视图，复用公共输入壳与按钮；原生 textarea 和独立 Footer 共同表达消息正文编辑几何，不重建普通表单 Field。IME 识别复用 `shared/lib/browser/ime-keyboard-event.ts`，合成输入期间不执行快捷键；普通 Enter 换行，Ctrl/Meta+Enter 提交，Escape 取消。无变化或空内容不发命令，实际提交继续由上层绑定原 round。
 * - `user-runtime-wake-trigger.tsx`: 非用户输入的触发行——runtime 自唤醒（`metadata.input_kind=runtime_wake`，后台任务完成后智能体自行继续）、主窗口定时任务到点（`metadata.input_kind=scheduled_task`，摘要只显示 `task_name`）与跟进到点（`metadata.input_kind=follow_up`，摘要只显示 `follow_up_note`）、项目线程收到的输入（`coordinator_message`：`thread_start=true` 是 Nexus 交来的任务，不显示，任务详情顶栏的标题已说明；带 `from_thread_title` 是另一条线程的消息，其余是 Nexus 的补充，摘要是 `coordinator_note`）与协调者收到的线程输入（`thread_update`：一轮的回报，`thread_message=true` 时是线程捎来的话，摘要是 `thread_title`），均不展示给模型的指令包装——不渲染用户气泡，而是位于 Assistant 阅读轴上的单行触发分隔条：无框图标与正文左缘同列，触发文案、可截断的 runtime 原文摘要同一行，时间悬停才显示；无编辑、重跑或复制动作。个人助理呈现下 runtime 自唤醒不显示，后台任务收尾由紧接着的回复说明（`isHiddenHostTrigger`）。触发事实由 `user-message-model.ts` 的 `projectRuntimeWakePresentation` 投影。主窗口宿主 run 没有回复时，同轮 `host_run_outcome` 系统记录经 `projectHostRunOutcome` 并进分隔条后缀（无需提醒 / 未完成 / 已停止），该记录不作为系统事件单独渲染。
 * - `message-user-attachments.tsx`: 先投影附件名称与作用域动作，再使用公共 UiButton 或静态 UiBadge 渲染工作区附件。
 *
 * 附件是否可打开只由工作区 Agent 作用域决定；编辑视图不持有消息标识或调用上层会话命令。
 * User 入口在消费侧声明消息、正文、附件和复制动作的最小结构，不依赖 Assistant 状态或控制器返回类型；上游按角色筛选后必须保留 `UserMessage` 具体类型，不得要求视图重复判别角色。
 *
 * User 入口按 exact Session、Agent、Message、round 身份重建局部编辑/复制/折叠状态，不能把旧草稿带到另一个消息。可 hover 的桌面上（含窄栏），时间浮在气泡正下方、动作工具条浮在气泡右上角，都不占文档流（定位由 `theme-recipes.css` 的 `.nexus-chat-user-meta` 与 `.nexus-chat-hover-toolbar` 持有）；触屏无 hover 时回到气泡下方常规流，并保持可见且可操作。
 *
 * 外部 IM 经配对发进群聊的消息带 `external_source`（渠道 + 发送者称呼），`user-message-content.tsx` 在气泡顶部与 Goal 标记同层显示“来自微信 · 名称”；只做展示，不参与对齐或动作判断。
 *
 * L2 | 父级: features/conversation/shared/message/item/view/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/shared/message/item/view/index.ts（L2）
 */
export {};
