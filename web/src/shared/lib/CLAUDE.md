# Shared selection, browser and React adapters

本目录只持有与 Nexus 业务身份无关的纯选择投影、浏览器能力和 React 生命周期；组件 DOM、样式和业务决策由调用者持有。

- `selection-options.ts` 是同名/缺名候选序号与缺项当前值显示的中立算法；候选和显示目录分离，目录不能增加候选。调用方传入普通 value、名称、可选创建时间与文案，不读取 Agent/Room 类型或 Store；原顺序/value 保留，序号不持久化，禁用显示项不成为资源资格。

- `browser/ime-keyboard-event.ts`：唯一原生输入法事件识别，覆盖 composition、Process 和兼容键码；不持有应用快捷键、提交命令或 composition 结束后的计时状态。
- `browser/clipboard.ts`：唯一剪贴板能力适配，处理异步 API、原生回退、临时元素释放与焦点恢复；业务不得直接调用 `navigator.clipboard`。
- `browser/download.ts`：唯一临时 anchor 下载适配；Blob URL 延迟 60s 撤销，请求、鉴权、桌面 reveal 和文件名规则留在调用方。
- `browser/session-once.ts`：标签页会话内一次性哨兵；启动恢复与桌面 token 失效重载共用，存储不可用时拒绝动作。
- `react/use-copy-to-clipboard.ts`：仅绑定本地复制成功反馈；卸载清理计时器并忽略迟到反馈，不取消已提交的原生复制。
- `react/use-resettable-state.ts`：按调用者提供的 key 重置本地状态，不解释 Session、Room 或资源 revision。
- `react/use-mouse-drag.ts`：首页辅助面板与文件目录分栏的共用鼠标拖动生命周期；主键松开、窗口失焦、文档隐藏和调用方停用均结束，卸载释放监听。只传递仍按住主键的移动，尺寸、方向和边界留在布局 owner；侧栏的指针捕获/折叠热区保留独立职责。
- `react/use-media-query.ts` 是媒体条件首次读取、变更订阅和清理的唯一所有者；没有 matchMedia 时返回 false。`use-prefers-reduced-motion.ts` 只绑定固定系统动效查询，不重复实现监听，不定义业务断点或动画。
- `react/use-minute-clock.ts`：按自然分钟更新纯展示时钟；停用、文档隐藏或卸载时释放计时器，回到前台立即同步。每个消费列表共用一个时钟，不调用业务读取或推断任务状态。
- `react/use-document-visible.ts`：以 `visibilitychange` 订阅文档可见性，供装饰动画在后台暂停；不推断用户在场或业务活跃。
- `react/use-textarea-height.ts`：依据真实 textarea 排版、输入和宽度变化测量高度；不通过 React 状态替代浏览器几何。
- `react/use-scoped-snapshot.ts`：异步结果按作用域键写回的唯一快照边界；提交在调用时与 React 应用更新时双重校验作用域和挂载，切换后直接投影新作用域初始快照。请求代次、作用域对象等由领域 Hook 组合追加，不复制提交模板。
- `react/use-owner-fenced-request.ts`：同一资源单个读或写事务的同步单飞票据、最新请求 + auth owner 代次栅栏与可渲染进行中状态；Preferences 与 Echo 的保存、修复和对账共用，领域失败分类与恢复资格仍归调用方。
- `react/use-pending-command.ts`：同一作用域唯一在途写命令的同步 ref 锁与可渲染进行中动作；业务只定义动作判别联合，不复制锁模板。
- `react/page-header-actions-context.ts`：跨层共享无 DOM 的页头动作插槽；App 持有挂载点和响应式生命周期，页面只读取目标。

直接导入职责文件；不恢复 `hooks/ui` 转发入口或聚合导出。

- `humation/` 内置 MIT 上游组合头像源码与素材，Nexus 扩展素材、短标识校验及 SVG 渲染由该目录统一维护。
