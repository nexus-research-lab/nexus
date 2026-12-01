/**
 * 技能市场
 *
 * ## 目录边界
 *
 * - 根目录只保留页面编排、共享正文 Header、搜索入口和导览定义；技能库/社区来源是页面内容模式，复用跨领域 `UiDirectoryTabs` 的单行线性页签并与右侧搜索控件同排，与 Connector、Pairing 目录保持一致；不得改用表单型 `UiSegmentedControl`、撑满胶囊组或重建私有筛选按钮。
 * - `skills-header-actions.tsx` 在手机布局用统一 IconButton + ActionMenu 承载导入、更新和来源；桌面只常驻“导入”，检查更新与来源收进同一个更多菜单（导览的更新步骤指向该菜单）；动作与全部等待图标复用共享 Header、Button 和 Spinner，不恢复重复的技能 Surface Header、私有按钮或水平留白。
 * - 技能目录与外部搜索结果共用 `shared/skill-directory-card.tsx` 的头像驱动卡片，在桌面统一显示三列，窄窗逐级收拢；整卡选择动作、标题、两行用途摘要和必要元数据分别复用共享 Button 与 Typography。加载、无结果使用 `UiResourceState`，更新区使用 `UiPanel + UiListRow` 的单层紧凑列表；不得在这些状态面内再次嵌套目录卡、手写可点击行、字号、字重、圆角或 Spinner。
 * - `controller/` 管理目录查询、外部搜索、来源配置、异步操作与反馈状态。
 * - `catalog/` 负责技能目录和更新提示；Skill 卡片、更新条目与 Agent 技能页共用按 `skill.name` 生成的静态数学曲线身份标记。已安装目录卡只投影名称、本地化说明与更新/删除动作，来源、作用域、标签和使用状态留在详情；更新条目使用 32px 身份标记与等高主动作，刷新图标只表达重新检查，更新检查仍由 `skills-catalog-model.ts` 投影。
 * - `external/` 负责社区来源结果、来源管理和预览；身份、来源、导入状态与预览内容统一由纯模型投影。
 * - `shared/` 只统一能力页 Skill 卡片的几何、覆盖点击层与内容层级，不接管领域状态。
 * - `import/` 负责本地与 Git 导入表单。
 * - `detail/` 按路由编排、请求控制器、展示模型和纯视图分离技能详情与 Agent 使用矩阵；Markdown 与部署失败说明留在详情域。
 * - Nexus 随产品提供的 Skill 在目录与详情中共用 `lib/skill-description.ts` 的产品展示标题和双语短摘要；`execution-orchestrator` 与 `goal-manager` 分别稳定显示为 `WorkGraph Orchestrator` 和 `Goal Manager`。来源元数据和真实 Skill 内容保持不变，内部命令名与宿主协议不直接作为目录文案。
 * - Nexus 已知分类通过 `lib/skill-category.ts` 按 `category_key` 投影双语名称；未知分类视为用户数据并保留服务端名称。分类只作为已安装目录的分区标题，不再提供分类下拉；社区模式保留来源筛选。
 * - 全局技能市场不接收 Agent workspace Skill；这类 Skill 只由对应 Agent 设置页投影。
 *
 * ## 约定
 *
 * - 子视图只接收自身消费的小接口，禁止传入完整市场控制器。
 * - 目录与详情不得根据 `source_type` 维护平行兜底；新增来源必须先补齐各自的穷尽映射。
 * - 外部技能身份与导入状态只允许由 `external-skill-model.ts` 生成，controller 不持有展示投影。
 * - 异步请求的竞态由所属 controller 处理，视图不得自行维护请求版本或修正结果。
 * - 详情更新与删除复用市场命令，命令用明确结果决定后续刷新和导航，不重复调用 API。
 * - 更新检查必须区分“已是最新版本”“发现更新”和“来源检查失败”；单一失败展示 Skill 名称及后端原因，禁止把失败拼接为“暂无可更新”。
 * - 更新检查状态只保存数量与失败事实，视图按当前语言生成提示，切换语言不得复用旧文案。
 * - 新增流程时先确定状态归属，再决定目录；不得把领域逻辑放回通用 `hooks/`。
 * - Skill 导入、来源管理和外部预览统一使用 plain Dialog：标题只命名当前对象，格式规则默认折叠，来源目录只显示名称、类型、地址、必要凭据状态和真实错误，不在每行复述适配器实现。
 *
 * - 目录读取失败独立投影 loadFailed：初次失败不得显示“暂无技能”，恢复只调用只读 refresh；已有分组在刷新及刷新失败期间继续保留，错误说明与重读动作由公共 ResourceState 承载。
 * - 更新摘要不拥有按状态调色的私有背景/边框，统一使用 UiPanel；状态由文字、图标与徽标表达。更新行与已安装卡共用产品展示标题，缺版本使用本地化占位。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
