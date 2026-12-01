/**
 * sidebar/ - Home 侧栏
 *
 * - 真人私聊移出列表复用 PATCH 的 hide_direct，保留原幂等命令直到确认。仅移出本人列表，双方历史不变；重新打开或收到新消息时恢复会话。
 *
 * - 聊天与联系人侧栏的搜索框与提醒条固定在顶端不参与滚动；下方目录列表独立滚动（`scrollbar-stable-gutter` 预留滚动条宽度，列表内的加载占位与邀请列表不再自带水平边距），并通过 `useScrollFade` 与 `data-sidebar-scroll` 在滚动上下端呈现类似聊天内容的淡入淡出遮罩。
 *
 * - 聊天摘要使用共享 Markdown `summary` 入口并注入当前语言的公式标记；不在侧栏运行 KaTeX、展示公式滚动区或修改原始摘要。行高/截断仍由共享列表及目录密度负责。
 * - `sidebar-directory.ts` 只提供共享 Home 目录；聊天和联系人入口都不得在侧栏订阅 Agent runtime。
 * - `../home-directory-refresh-error-notice.tsx` 是聊天侧栏和联系人侧栏共用的 stale 目录恢复入口；它只提供安全重读，并通过 `UiInlineNotice` 获取提示与动作视觉，不得自建错误卡片。
 * - `../room-activity-resource.ts` 在每个 Room ID 内按精确 Conversation/Session source 隔离瞬时执行集合，再为聊天行取并集；DM 与群组不分叉，另一个空会话不得清掉仍运行的会话，待确认优先于工作中。
 * - `sidebar-conversation-model.ts` 只投影真实 Room/DM 目录项；主智能体 DM 固定置顶且不可删除，其他条目仍按最近活动排序，活动时间按当前界面语言格式化；未读状态由 `sidebar-unread-model.ts` 统一聚合。
 * - 聊天行摘要显示 bootstrap 提供的最新 assistant 回复预览，不能用会话标题冒充消息；后端只读取最近两个 round，单个历史损坏不得阻断目录。目录首次失败必须与真实空目录分开展示并提供重试，后续刷新失败继续展示最后成功目录并使用非阻塞提示。
 * - `use-chat-sidebar-controller.ts` 负责聊天列表导航、Room 创建和删除事务，视图不得直接调用 API 或 Store 命令。
 * - 已登录 Control 远程账户且 Relay 可用时，控制器把当前用户加入的在线 Room 作为普通不可删除条目投影进同一目录，并复用统一的置顶、活动时间与标题排序；本地与在线建群共用同一个创建弹窗，在线类型只在 Relay 可用时出现并额外提供 Team 真人邀请。目录读取与显式建群由 `features/team/` 持有，桌面本地免登录用户不得探测 Relay。
 * - Room 删除确认必须以同步锁阻止重复提交；只有 FailureCore 或 exact 目录对账明确证明 `not_applied` 才能再次 DELETE。传输中断、旧接口失败或提交证据不明一律保留确认面，先通过 bootstrap 权威目录核对 exact Room；核对失败只能再次读取，不能重放删除。界面只说明结果、已有数据影响和下一步，不展示内部 effect、code、请求 ID 或清理阶段。
 * - `chat-sidebar-panel.tsx` 与 `contacts-sidebar-panel.tsx` 是两个独立入口，不再通过聚合文件互相耦合。
 * - 联系人搜索右侧的创建图标是创建智能体的直接入口，必须以 `view=create` 路由意图打开共享 Agent 编辑器；联系人空态中的管理动作仍只进入目录。聊天和联系人共用 `SidebarSearchField/SidebarSearchAction`，完整搜索名称与创建命令由各页面提供，不复制输入或按钮视觉。
 * - `sidebar-list-rows.tsx` 以头像、元信息、状态和摘要子视图渲染目录行；删除按钮使用紧凑的 `size="xs"` 动作并局限在元信息（日期）槽内部定位，悬停或聚焦时仅替换日期位置，不跨行侵入摘要正文与底部未读计数；无删除动作的行不受影响；桌面与手机的聊天、联系人身份锚点统一使用 40px 头像，手机聊天目录使用 80px 行高，ContactRow 保持 72px 密度且只显示静态 Agent 目录信息，不推导运行态。会话状态由 `conversation-status-dot.tsx` 以压在头像右上角、带页面底色描边的色点表达（等你回复为品牌蓝，工作中为低饱和蓝灰 `running`），文字作为读屏标签与悬停提示，首页「正在进行」以 inline 形态复用同一组件，把色点排在行尾；两者都保留头像活动外圈，不使用完成态绿色。
 * - 聊天与联系人目录的加载行必须复用 `UiSkeleton` 的语义明度、动效与 reduced-motion recipe；本目录只编排与真实行一致的头像和文字宽高，不得手写占位颜色或 `animate-pulse`。
 * - 聊天、联系人和能力目录的当前行统一使用共享侧栏中性浅灰底面，不显示独立边框或浮起阴影；非当前行保持透明且没有框线，只降低文字明度，不得恢复左侧品牌色窄活动标记。
 * - 桌面导航轨、目录栏和主画布之间不得使用贯穿高度的硬分割线；导航轨使用最深的主题薄材质，目录栏使用中间材质，画布保留环境底面，交界只由宽而低对比的主题阴影表达。浅色、深色和雨夜背景必须复用同一层级语义，不得在组件中写死某一主题颜色。
 * - 普通聊天目录点击进入 Room 根路由，由页面恢复该 Room 最后激活的 Conversation；存在明确未读 Conversation 时仍直接进入未读目标。固定置顶的主智能体 DM 只有一个主窗口对话，点击直接进入该 Conversation，不恢复历史标签。
 * - 目录 bootstrap（`/launcher/bootstrap`）幂等保证主智能体默认 DM 存在，因此聊天空态不再承担“先创建联系人”的首启分支。
 *
 * - 目录 last_reply_preview 必须先经 message-content-model 的 stripRoomControlMarkers 再进入 Markdown 摘要；不在侧栏重复维护控制标记名单，纯标记结果为空，不改目录原始快照。
 *
 * - 联系人私聊准备按路由代次屏蔽迟到导航和卸载后的副作用，同一智能体的 pending 请求禁止重复发送；只有服务端证明未应用才允许显式重试，其余失败只引导查看聊天目录核对，不自动重放准备命令。
 *
 * - 在线建群提交使用同步 in-flight ref 防重，失败继续复用相同名称的原 request identity；并发点击不能重复发起请求。
 *
 * - 在线真人 DM 保持 `team` 路由，使用 `directUserId` 选择真人头像；邀请人已有 DM 时在私聊内处理邀请，侧栏仅保留尚无 DM 的历史邀请和群主恢复入口。
 *
 * - 联系人侧栏通过共享分段控件切换“Agent｜组织成员”；真人列表复用侧栏行，点击进入 `/contacts?view=members&member=...` 详情，发消息才创建 DM；真人行复用 Agent 的悬浮聊天图标，图标点击阻止冒泡并直接打开 DM。聊天侧栏不放独立私聊入口。
 *
 * - 在线 Room 的未读数直接投影 Relay unread_count；阅读水位按 Control 真人持久化，排除本人消息，但包含本人 Agent 的公开回复。在线目录更新继续消费本人 directory WS。
 * - `sidebar-teammate-card.tsx` 只渲染「你的 AI 队友」引导卡；聊天与联系人面板在目录中只有主智能体时展示（联系人侧栏不列主智能体）（次按钮分别为创建群聊与管理联系人），搜索时不展示。卡片外缘与列表行激活底色同宽，内容左缘对齐行头像、右缘对齐行时间，不得再加外边距偏移。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
