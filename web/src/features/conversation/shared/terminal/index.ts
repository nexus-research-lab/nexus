/**
 * Workbench Terminal
 *
 * - 终端只属于桌面 App：网页端不提供入口，后端只在 desktop 模式挂载终端接口；在别人的服务器上开 Shell 既不安全，体验也不如本机。
 * - `workbench-terminal-view.tsx` 懒加载 `@xterm/xterm`，按标签持久化的 `terminalId` 重新挂接仍存活的 PTY，缺失时才新建并立即回写绑定；标签首次可见后才挂接，避免隐藏宿主按默认列宽回放快照而错行。
 * - WebSocket 意外断开按退避重连，`onopen` 先 reset 再接收服务端环形缓冲快照，重连不叠出重复内容；输出滞后由服务端以 TryAgainLater 断开后走同一重连路径。重启先关闭旧 PTY 再新建。
 * - `terminal-font.css` 与 `terminal-font.ts` 在 Terminal 懒加载分块内通过标准 CSS `@font-face`（`NexusNerdSymbols`，400/700 字重 + `unicode-range`）引入精简终端符号子集 `SymbolsNerdFontMono-Terminal.woff2`，避开 WebKit 对 JS `new FontFace("含空格家族名")` 的匹配差异；字体栈剥离 `--font-mono` 前置泛型后按「主等宽字体 → `NexusNerdSymbols` → 本机 Nerd Font → 系统符号/Emoji/CJK → 尾部 `ui-monospace, monospace`」拼接，就绪后清空字形缓存重绘。
 * - `terminal-buffer-output.ts` 从 xterm.js 活动缓冲区尾部合并软换行、剥离私用区（PUA）提示符图标并按行/字符预算提取可读片段，供未选中时一键「发送最近输出」到聊天输入框。
 * - `terminal-theme.ts` 只维护 ANSI 调色板，主题切换热更新而不重建会话。
 * - 沙箱/上限等后端拒绝以 `failure.code` 映射为本地化说明，视图不展示服务端 detail。
 *
 * L2 | 父级: features/conversation/shared/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/shared/index.ts（L2）
 */
export {};
