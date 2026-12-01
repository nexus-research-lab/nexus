/**
 * Contacts 页面
 *
 * - 页面入口只在目录、详情和创建弹窗之间装配，不直接调用 Agent 或 Room API；既有 Agent 的管理入口统一落到详情页。
 * - `contacts-page-model.ts` 统一投影加载/目录/详情联合状态和删除确认文案，不复制编辑器初值。
 * - `controller/` 持有 Agent 目录、当前详情 Agent 的好友、私信 Session、游标历史、实时刷新与发送事务，以及编辑和删除确认状态；普通群聊不进入联络资源。
 * - `orchestration/` 解释 `agent` 查询参数并负责返回根目录、DM、单成员 Room 和删除后的路由跳转。
 * - 新建 Agent 需要 Humation 随机头像：素材已就绪时同一次点击直接打开弹窗；仍在加载时进入 `opening`，目录“新建智能体”按钮显示忙碌并禁用，到达后打开；关闭、重新打开或卸载都推进代次，迟到结果不得打开弹窗。
 * - 创建编辑器状态使用互斥联合类型，不得同时维护 mode 与 open 镜像；既有 Agent 的编辑状态由详情路由承载，不再保留第二套编辑弹窗快照。
 *
 * 页面加载提示从对应双语目录读取，并交给 WorkspaceLoadingState 统一呈现。
 *
 * 删除展示模型接收 t，所有确认/失败/下一步文字来自 contacts.delete 双语目录。语言只改变文案，不改变领域证据决定的删除/刷新与危险程度。
 *
 * - `view=members` 装配组织成员详情，`member` 仅选择当前组织目录中存在的人；不挂载 Agent 编辑控制器，浏览详情不创建会话。
 *
 * - 组织成员默认页展示可搜索成员列表；正文复用 `WORKSPACE_CONTENT_PAGE_CLASS_NAME`、`WorkspaceContentHeader` 与列表面板，不自建居中窄列。选中成员进入详情，可返回列表。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
