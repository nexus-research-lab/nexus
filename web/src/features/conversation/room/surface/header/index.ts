/**
 * Room Surface Header
 *
 * - `room-header-tabs.ts` 独占 DM/Group 共用的 Tab 类型、视图定义与 Tour 锚点。
 * - 普通 DM/Room 的桌面 Header 提供工作图、子智能体快捷入口和工作台开关（文件/终端/浏览器在工作台标签内打开；工作台打开后开关移交工作台顶栏右上角；工作图与子智能体此时已是工作台标签，Header 连同这两个入口一起让出，不重复渲染）；主智能体主窗口只保留工作台开关，同样靠右只显示图标。工作图只在当前会话已有托管 Execution 时出现，子智能体只在任务目录非空（或读取失败需要查看恢复提示）时出现；对应面板已打开时入口保留，以便再次点击关闭。消息内的工作图与子任务入口不受此影响。窗口收窄不得隐藏、禁用或把视图收入溢出菜单。任何宽度都只显示图标，名称由共享 Tooltip 与读屏标签承载，不得把视图移进辅助菜单。
 * - Group Room 成员入口与桌面视图入口使用同一渐进收缩规则：常规宽度只显示头像（不显示“成员”文字，人数与名称由共享 Tooltip 承载），窄容器显示成员图标；只有进入不超过 559px 的专注模式后，才由移动端三点菜单按可用性接管这些入口。
 * - Header 通过 `navigationTrailing` 装配 `history/room-history-menu.tsx`；历史不参与右侧辅助面板切换。
 * - 会话标签之后的视图、历史与成员分别归共享工具区和协作区排布；桌面 Header 不保留三点菜单或“查看引导”入口，DM 与 Group 不得在业务层重复添加组间距或另设控件高度。
 * - DM 与 Group Header 只装配各自身份、会话标签和领域动作，不复制共享导航结构；活动视图的再次点击由上层统一投影为关闭。
 *
 * L2 | 父级: features/conversation/room/surface/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/room/surface/index.ts（L2）
 */
export {};
