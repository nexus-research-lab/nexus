/**
 * 应用宽侧栏
 *
 * - `sidebar-wide-panel.tsx` 只组合折叠/展开视图和唯一引导中心弹层；手机一级目录强制展开并占满可用宽度，同时把系统操作收进左侧 Dock。折叠、引导、更新和退出等 32px 圆形系统动作固定复用 `UiIconButton shape="round"`，不得各自重写 hover、active、focus 或 tooltip。
 * - `use-sidebar-wide-panel-controller.ts` 独占路由、认证、通知、目录摘要与 Sidebar/Room Navigation Store 装配；固定会话点击进入 exact Conversation，拖放只重排持久偏好，X 只取消固定且复用 `UiIconButton` 的 24px 圆形动作；Desktop 本地主体显示远程登录，网页与 Desktop 的密码 Session 显示退出，单用户免认证与访问令牌不得暴露无效退出动作；手机目录中的能力 Tab 进入 `/capability`，桌面仍直接打开默认能力页。
 * - `sidebar-wide-panel-model.ts` 纯派生主 Tab、固定会话标题/路由与标签。
 * - 固定会话整块同时承担 48px Dock 布局、原生拖放源和落点几何，保留一个由该视图拥有的原生 button 例外；取消固定属于普通图标动作，必须使用 `UiIconButton`。架构门禁锁定该文件只能存在这一处原生命中区。
 * - `use-sidebar-panel-resize.ts` 只管理拖拽边界，不读取 Store。
 * - `sidebar-sky-schedule.ts` 是品牌栏天空变体随本地时间切换的唯一规则表（05–09 晨曦、09–18 晴空、18–22 夜空、22–05 流星）；`use-sidebar-sky-variant.ts` 是唯一时间订阅，先读取 `shared/theme/sidebar-sky-preference.ts` 的外观偏好（跟随时间 / 固定变体 / 关闭），只有跟随时间时才在时段边界、窗口重新可见或获得焦点时重算，关闭时返回 null，由 `sidebar-wide-panel.tsx` 把结果传给视图；视图在 null 时不挂载天空并以 `data-sidebar-sky="off"` 撤销品牌栏浅色覆盖。
 * - `view/sidebar-panel.tsx` 用单一常驻壳层处理展开与收起；顶部品牌栏只承载链接 `/app` 的 NEXUS 字标与折叠控制，聊天、联系人、能力和固定会话共同对齐导航轨的水平中心轴，轨道尺寸与纯图标规则由 `design.md` 定义，主 Tab 与固定会话必须复用同一 32px 图标框表达选中和 hover；有固定会话时，`sidebar-pinned-conversations.tsx` 仅在展开态于能力下方显示短分割线，固定会话仅展示 Agent/Room 头像、悬浮显示完整会话标题，继续同一 Dock 中轴并支持按落点拖放排序，X 位于右上外沿且只提交取消固定。Nexus 主智能体不再拥有独立 Dock 动作或 Focus 侧栏，而是复用聊天目录行。桌面收起时整个侧栏退到 0 宽并进入 inert，只在工作区顶栏安全区保留展开控制；导航轨、目录、账号头像和外缘 hairline 不得留下占位。聊天、联系人和能力目录的放大触控间距只在 559px 手机单窗断点生效，中等宽度桌面保持紧凑 gutter。手机全宽目录顶部只保留品牌。设置、引导、桌面更新与有效退出仅在展开态进入导航轨底部的账号头像菜单；更新入口只在桌面桥接确认有新版本时出现。展开态复用 `desktop-rail` 的主题底面，让导航、目录和主画布通过相邻中性灰阶分区；只有与主画布相邻的展开侧栏绘制置顶且不透明的全高外缘 hairline，手机全宽目录和独立设置侧栏不得误用。
 *
 * 路由到主 Tab 的映射保持单一来源；业务引导统一由 `features/onboarding/` 提供。
 *
 * - 导航轨底部只保留一个账号头像按钮（36px 命中区、28px 圆形头像，桌面有新版本时右上角显示主色小点），不再有独立底栏、分隔线与设置齿轮；点击从头像右侧弹出账号菜单（底边与头像底边对齐、向上生长，右侧不足时翻到左侧）：头部为头像、名称与可选副标题（组织名或与显示名不同的登录名，本地免认证主体不显示），分隔线后依次为个人资料、设置与桌面更新，再分隔为引导中心与有效登录/退出。仅有效密码认证会话显示退出。账号资料与退出可见性由 controller 投影，菜单复用 UiActionMenu header，头像复用 UiAgentAvatar；引导锚点绑定头像按钮。
 *
 * - resize 只响应主按钮且命中面板内部右缘 8px；右键与面板外侧事件不得启动拖拽或激活热区。
 *
 * L2 | 父级: features/navigation/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/navigation/index.ts（L2）
 */
export {};
