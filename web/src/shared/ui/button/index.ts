/**
 * 按钮原语
 *
 * - 本目录拥有按钮和图标按钮的交互结构及样式投影。
 * - 生产 TS/TSX 文件必须在首条代码前保留真实、非空的 `INPUT / OUTPUT / POS` 合同；`scripts/frontend-file-contract.mjs` 递归检查本所有者，新文件同样受约束。
 * - `split-button.tsx` 只组合一个共享边界内的主动作与可选菜单动作；两个命令保留独立 button、焦点和 ARIA，菜单开关及选择事务仍归消费者。
 * - 业务命令、权限判断和加载事务由消费者负责。
 * - 非中性 ghost、text 与图标动作共享同一组 tone 配方；危险和成功实底使用主题配对前景，不能各自硬编码白字或复制颜色矩阵。
 * - 不可用的 primary 由样式所有者降为同 variant 的中性色；正在执行的动作须显式传 `aria-busy`，保持原 tone、尺寸与 disabled，不能从 disabled 或文案推测事务。danger/success 不降成中性色，禁用控件不响应 hover 变色。普通标签统一 medium 字重与图文间距，具体尺寸以 `design.md` 和共享 size map 为准。
 * - `button-styles.ts` 是 primitive 内部视觉投影；`features/pages` 必须渲染 `UiButton / UiLinkButton / UiIconButton`，不得导入样式函数再手写原生 DOM。需要的 size/tone/variant 类型由 `button.tsx` 一并导出。
 * - `UiIconButton` 用显式 `tooltip`、`title` 或字符串 `aria-label` 驱动共享 Tooltip；`tooltip={null}` 显式关闭提示，仍独立保留 `aria-label` 或 `title` 提供的可访问名称。省略 `tooltip` 保持自动回退；原生 `title` 不再下发给按钮，避免两套悬浮提示叠加。
 * - 触发器已经拥有业务详情浮层时必须传 `tooltip={null}`；详情独占 `aria-describedby`，不能再叠加自动短提示。
 * - `UiIconButton` 在滚动或裁剪容器中可显式传 `focusInset`，由公共样式所有者把键盘焦点环收在命中区内；默认仍使用外环，页面不得通过 `ring-*` 覆盖焦点样式。
 * - `UiIconButton` 默认使用随尺寸变化的控件圆角；只有导航返回、更多操作等明确的圆形图标动作才传 `shape="round"`。业务层不得用 `rounded-*` 覆盖形状。
 * - Button 尺寸直接映射 App Typography：`2xs / xs / sm` 分别承载微型工具条、紧凑动作和次级动作，文字分别使用 caption / metadata / supporting；普通 `md / lg` 使用 control。具体高度与字号以根目录 `design.md` 和共享 size map 为准。文字与链接 Button 默认按尺寸使用标准控件圆角，标签式动作通过 `shape="pill"` 取得胶囊外形；IconButton 的 `2xs / xs / sm / md / lg` 固定为 20/24/28/32/36px。业务层不得用 `rounded-* / text-* / leading-* / font-*` 覆盖。
 * - `surface` 只靠填色成形、边框保持透明（单闭合边界）：一组次级动作并排时不出现一圈圈描边；需要稳定分组边界才选 `outline`。surface 与非中性 ghost 的 hover 只变底色和文字，不再加深或着色边框。按压反馈统一由 `ui-press` recipe 持有。
 * - `outline` 用于与页面同层、需要稳定分组边界但不需要底色或阴影的动作；默认透明且保留轻边框，hover 才增加轻中性底。Ghost 与 text 按钮默认透明且无边界并使用次级文字，hover 使用轻中性底，checked / current-page / expanded / pressed state 使用更明确的中性活动底；状态切换不得增加边框或改变几何。品牌色只归明确的 primary 动作，危险色只归 destructive 动作，`success` 只表达已完成的短暂确认状态（例如复制成功），不能代替常规选中态。
 * - `button.test.tsx` 使用真实表单、链接、图标动作、点击与键盘焦点证明默认 `type=button`、显式 submit、disabled、导航语义和可访问名称合同；业务层不得以源码断言替代这些行为测试。
 *
 * - 文字按钮与链接的 title 仅作为共享 Tooltip 文案，不下发原生属性；完整可见文字不重复提示。文字动作的补充悬停说明不在焦点归还时自动弹出，避免挡住上层菜单或模态的 Escape。
 *
 * L2 | 父级: shared/ui/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 shared/ui/index.ts（L2）
 */
export {};
