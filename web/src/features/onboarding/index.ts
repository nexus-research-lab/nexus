/**
 * 应用引导域
 *
 * 本目录拥有跨页面 Tour 目录、引导中心业务编排与 Tour 运行时；`tour/` 持有契约、Provider、桌面/浏览器持久化与浮层，Tour 依赖产品存储键与桌面 Bridge，因此不属于 `shared/`。
 *
 * - `tours/` 定义稳定 ID、锚点和步骤描述，不读取路由或 React 状态。
 * - `guide-center/` 管理目录投影、自动启动与跨页面导航命令。
 * - `provider-setup/` 提供从聊天表面启动的 Provider/默认模型初始化向导；向导只编排现有 Settings API，不替代高级 Provider 设置。保存 Provider、模型目录与显式选择、连接测试、默认选择是四个独立阶段：每次副作用前先写 owner-scoped 恢复记录，响应丢失后只用精确 Provider key、configuration version、非敏感配置指纹、测试时间或偏好快照对账，不能重复已完成阶段。恢复记录不得保存 API 密钥、Base URL、完整请求或 HTTP 身份；无法证明时保持只读并由用户明确开启新意图。可见结构固定为单栏 plain 选择、凭据和验证流程，不展示吉祥物侧栏、重复 Logo 或连接后的功能营销清单。
 * - 页面只注册当前 Tour 并提供锚点，不复制引导中心导航规则。
 * - Provider 目录初始读取使用共享 `lg` muted Spinner，连接验证阶段使用 `sm` primary Spinner；向导不得自行维护尺寸、颜色、旋转或 reduced-motion class。
 *
 * Provider 向导初始化只依赖打开状态、owner scope 和 runtime；语言切换更新文案而不重载目录或清空凭据草稿。连接提交用同步 ref 防止同一事件批次重复启动，持久恢复记录仍由阶段逻辑管理。目录加载使用具名 ResourceState，场景及失败标题复用公共 Typography。
 *
 * 模型目录阶段复用 Provider fetch API 并携带配置版本；目录获取后不自动测试或完成向导。用户可选择目录模型或手填 ID，提交前重读权威版本，再测试 exact 模型并设为默认。目录请求已开始后，恢复只读本地权威模型列表，不自动重复抓取；测试或默认选择结果未知时锁定模型并先对账。
 * - `provider-setup/provider-setup-dialog.tsx` 只派发向导事件并执行四阶段写入事务；向导状态、合法转移（打开重置、目录落地与 journal 恢复、编辑/失败/完成）与派生选择器由纯 reducer `provider-setup-state.ts` 独占，dialog 不得再用分散的 `useState` 成对修改场景、错误与 journal；持久 journal 的删除仍由 dialog 在派发前执行。场景视图归 `provider-setup-scenes.tsx`，阶段/失败类型、可见预设、写前 journal 的创建与先落盘后提交、默认偏好持久化归纯模块 `provider-setup-flow.ts`，后两者不得反向依赖对话框或场景。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
