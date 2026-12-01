/**
 * session-navigator/
 *
 * ## 职责
 *
 * - `conversation-session-navigator.tsx`: 会话刻度与非模态轻量预览卡渲染；预览固定使用共享 Popover 材质和语义层，不得复用 Dialog Header、Dialog elevation 或数字 z-index
 * - 刻度条和整张轮次预览卡的原生 button 是导航几何所有的连续命中区，不是普通文字/图标动作，因此不套 `UiButton`；该例外只允许本文档的两类命中区，预览内的文字仍必须消费 App Typography，新增独立动作必须使用共享 Button
 * - `session-navigator-model.ts`: 先把用户、Assistant 和结果摘要解析为轮次快照，再将已加载快照或索引记录按当前语言投影为导航项；固定状态、回退标题和摘要不得写死在视图中
 * - `session-navigator-ruler-model.ts`: 刻度尺寸、波形、颜色分段和讲者文案的纯视觉模型
 * - `navigation-dom.ts`: 将可见轮元素投影为带焦点距离的候选，再按包含焦点、最近距离顺序选择，不持有 React 状态
 * - `use-active-round.ts`: 当前可见轮同步和用户滚动中断；滚动订阅只随作用域重建，轮次列表变化只排入下一帧同步，不得在提交阶段同步读取布局
 * - `jump/`: 分离作用域化目标、缺失窗口加载队列、逐帧落点确认和跳转入口
 * - `use-conversation-session-navigation.ts`: 只组合展示状态和两个控制器
 *
 * 导航目标以滚动容器的 `data-conversation-round-navigation-target` 为唯一真相，
 * 不要再增加平行 ref 或局部状态镜像。
 *
 * 跳转事务必须绑定 `scopeKey`、索引中的 exact round identity 和请求代次。旧会话请求不得释放新会话锁、
 * 清除新导航目标或修改当前活动轮；加载与落点修正共用一次 `auto` 滚动事务，不得让浏览器 smooth 动画跨越异步提交。只有目标正文已驻留且 DOM 确认可见后才能提交活动轮并释放导航所有权，失效和失败的导航目标也必须显式释放。
 *
 * 导航项中的 Agent ID 在数据投影阶段完成去空、去重；视觉模型只消费该不变量，
 * 不得再次清洗数据或读取原始消息。
 *
 * 讲者摘要只显示名称目录中的非空名称或 `lib/agent-display-name.ts` 提供的本地化智能体通称，不得用 Agent ID/前缀兜底；名称异步到达或变更时按当前 props 重新投影。共享 Frame 要求调用方显式传入名称目录，ID 仍只承担导航/归属/稳定配色。
 *
 * 预览在键盘焦点离开导航区域时关闭，刻度与预览之间的焦点切换保持打开；Escape 尊重输入法和已消费事件，关闭预览并从卡片归还对应精确轮次刻度，不触发跳转。
 *
 * L2 | 父级: features/conversation/shared/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/shared/index.ts（L2）
 */
export {};
