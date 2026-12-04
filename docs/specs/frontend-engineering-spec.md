# Web 前端工程与设计系统治理规范

以下静态约束已由 `web/eslint.config.mjs` 与 `web/scripts/*.test.mjs` 机械门禁，不再在文档中展开：层级依赖方向（`entries → app → pages → widgets → features → entities → shared`）、零模块循环依赖、禁止 `src/` 下出现 `CLAUDE.md`/`AGENTS.md` 或纯文档 `export {};` 的 `index.ts`、`no-alert`、语义样式归属（禁止业务层任意阴影、数字 z-index、硬编码 Tailwind 动效时长与原始 hex 颜色）、禁止业务层导入原语内部样式/定位模型、设置页禁止原生 `input`/`textarea`/`select`、`*/api/*` 禁止引入 React、禁止 `export *`、禁止 `utils`/`helpers`/`common` 兜底文件名、单元测试禁止 `fs`/`vite`/`typescript` 与内部 `data-recovery-*`/`data-resource-state-*` 选择器、`ui-gallery` 禁止进入生产构建、输入框零焦点态、CSS Token 完整性及 Windows 主题一致性。

本文件只保留不可机械替代的工程判断。

## 1. 抽象与晋升规则（三次法则）

- **公共 UI 分层**：`token → recipe → primitive（单个控件）→ pattern（多控件协作）→ domain widget`。
- **晋升门槛**：
  1. 首次使用留在所属 Feature 内部。
  2. 第二次使用先比较结构与可访问性再决定是否复用。
  3. 第三次使用——或涉及全局可访问性/键盘/叠层不变量——晋升到 `shared/ui/`。
- 禁止为单一消费者建薄包装组件，也禁止保留旧 Token 兼容别名（直接更新调用方）。
- 只有多个页面必须同步的几何数值才晋升为 CSS Token。
- 切片保持扁平：少于 3 个文件不建嵌套子目录；纯 `model/` 只返回语义值，不返回 CSS 类名字符串。

## 2. 原语与样式边界

- 共享原语暴露语义属性（`tone`、`size`、`variant`），不留样式逃生口；调用方 `className` 仅用于外层布局、间距与宽度。
- 业务层仅在 DOM 命中区表达自定义画布/图形几何时保留原生 `<button>`；能用原生按钮时不写 `<div role="button">`，禁止嵌套交互控件。
- 可编辑草稿行使用稳定 ID（禁止数组下标）；多实例单选组（如权限卡片）使用每实例唯一的 `name`。
- 响应式布局优先使用 CSS 与容器查询，其次才考虑 `useMediaQuery` 或 JS 尺寸监听。
- 修改公共视觉或共享原语前，必须复核全部消费者在窄屏/桌面、三主题、键盘焦点与叠层关系下的表现。

## 3. 行为测试与迁移纪律

- 测试只断言用户可观察行为（交互、ARIA/焦点状态、网络/WS 载荷），不断言装饰性 CSS 类名或内部实现结构。
- 每条契约在其唯一所有者处测试一次；优先扩展现有用例，不轻易复制新 fixture。
- Portal、滚动锚定、碰撞与响应式几何用真实 Chromium（`pnpm run test:browser`）验证，避免脆弱的像素截图矩阵。
- `src/` 中尚未迁移的旧代码属于已知历史债务，绝不作为新代码效仿的先例。
- `ui-gallery.html` 仅作为自愿使用的开发期查看页，不得演变为第二套组件实现或强制门禁。
