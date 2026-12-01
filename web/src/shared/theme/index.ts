/**
 * Theme
 *
 * - ThemeProvider 应用主题与聊天排版；Context 定义主题身份及 CSS 投影，排版存储由 chat-typography 独立持有。
 * - 宿主需要跟随的视觉主题（如桌面壳原生 chrome）经 ThemeProvider 的 `onVisualThemeChange` 由 app 层注入；本目录不直接依赖 `lib/desktop-bridge`。
 * - `sidebar-sky-preference.ts` 是侧栏天空偏好（跟随时间 / 关闭 / 固定变体）与变体类型的唯一状态源，经 theme-storage 持久化并由 ThemeProvider 跨窗口同步；时间表与插画仍归 `features/navigation/sidebar/`。
 * - ThemeProvider 的 Context 值只随主题变化；聊天排版订阅与 CSS 变量写入由叶子同步组件持有，排版调整不得重渲染主题消费者。
 * - ThemeOverlay 仅拥有主题专用装饰。系统减少动态效果时不挂载视频或 Canvas，雾层保持静态；文档隐藏时暂停 RAF 与视频，回到前台从原进度继续；雨滴按固定透明度档位分批绘制，每帧描边次数与雨滴数量无关。Canvas context 不可用不能使应用失败，卸载清理 RAF、resize 与视频播放。
 * - 装饰图形的粒子、色彩和合成保持主题私有，不上升为交互组件。
 *
 * - theme-storage 只保护可选本机视觉偏好；拒绝存储时仍应用实时主题/排版，不把它用作业务写入成功证据。装饰层使用 --layer-theme-decoration，低于菜单/反馈，按DOM顺序叠加雾与雨。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
