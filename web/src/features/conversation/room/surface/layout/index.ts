/**
 * Room 桌面布局
 *
 * - 入口只选择 DM 或 Room Thread 上下文；`RoomSurfaceContent` 组合主聊天和右栏。Thread 打开回调只随页面切换命令变化，标题、宽度和任务快照不得重建控制上下文；切换辅助页清除 Thread，重新打开精确 Thread 回到 chat，Session 变化仍由 live 发布 owner 清理选择。
 * - 控制器负责 Tab、联系人请求、子智能体来源和宽侧栏联动，视图不重复派生。`RoomSurfaceContent` 以当前 Execution 是否存在和 `useHasSubagentTasks` 投影 Header 的工作图/子智能体入口可用性，不为此另建资源。工作台的开关、展开与标签命令只经 `store/workbench.ts` 按 Room 读写；Header 的工作图/子智能体入口打开对应单例标签，Terminal 绑定通过 `handleBindTerminalTab` 回写标签。
 * - Header、辅助面板和 Thread 装配各自消费窄接口；消息轨道统一复用 `conversation/shared/thread/`，聊天面板必须常驻挂载。
 * - `room-surface-split.css` 让主聊天与 Thread、工作台右栏共用同一画布底色，两列之间只有分隔条绘制的 1px hairline（即拖拽条），不使用明度差、羽化阴影、导航层灰带或中央拖手。
 * - 桌面 Room/DM Header 保持共享桌面高度基线与拖窗热区；浏览器回退 60px，macOS 跟随原生红灯中心。非交互渐隐由主聊天容器裁剪，禁止越过分栏覆盖工作区，也禁止改成绝对 Header 或用消息 padding 补偿。移动端无并列工作区，渐隐仍从整宽 Header 下缘延伸。
 * - Thread 右栏只消费 `group/thread/live/` 的面板模型，不直接读取 Chat 会话或实时 Store；右栏只保留共享软分栏边界，内部 Header 与过程轨道不得再叠加装饰分割线。
 * - `room-side-panel-width.ts` 从同一边界数据生成辅助面板/Thread 的 CSS 限制、实际渲染像素宽度和可调整像素范围；`use-room-side-panel-resize.ts` 观察真正的百分比容器及视口，并独占鼠标拖动：鼠标与键盘都先夹到 CSS 限宽后的有效像素区间，再转换回原百分比 owner，不在不可见的百分比区间移动（否则回拖要先走完死区）；页面控制器只持有百分比，不再各自换算拖动坐标；容器变化只更新投影，不改写保存偏好。未挂载/零宽测量不启用调整，卸载释放观察与窗口监听。拖动期间暂停主侧栏自动收起/恢复，松手后统一结算；收起与恢复都按主侧栏展开时的容器与右栏实际渲染像素计算聊天栏余量，恢复额外要求 24px 滞回，杜绝临界宽度处的乒乓闪烁。
 * - 分隔条不自带视口断点，只要面板并排显示就出现（右栏在 559px 以下才转为 compact）；只在宽屏显示的 Thread 用 `wideOnly` 让分隔条与面板同步隐藏，不留无面板的拖动条。
 * - 右栏分隔条及面板通过稳定 ID 关联。左右/Home/End、焦点和范围语义由 PanelResizeHandle 统一；叶子面板不复制 min/max CSS 数值或私有键盘处理。
 * - Header 的 DM/群聊分支从同一份会话导航参数消费创建、关闭、删除、替换、选择和重命名命令，分支只装配各自身份/成员；主智能体 DM 以 `singleConversation` 隐藏会话标签与历史；重复点击当前辅助页仍关闭右栏，不更改 Session 集合。Header 只接收一个 Room 管理提交命令，不沿布局链传播成员增删和设置更新的底层回调。
 * - `RoomSurfaceContent` 把工作台作为与聊天列并排的整高列装配，聊天列内只保留 Header、正文与 Thread。工作台标签只在首次激活时挂载内容；收起工作台或切换标签只视觉隐藏，保留终端会话、浏览器导航与编辑状态，关闭标签才卸载。工作台与 Thread 互斥，打开工作台会关闭 Thread。右栏是具名 region，分隔条控制同一稳定区域。历史由 Header 的锚定菜单承载，不另开历史右栏。
 * - Room 写命令使用页面控制器已绑定的作用域，Header 不重复传递 `roomId`。
 *
 * L2 | 父级: features/conversation/room/surface/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/room/surface/index.ts（L2）
 */
export {};
