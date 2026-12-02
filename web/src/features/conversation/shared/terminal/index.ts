/**
 * Workbench Terminal
 *
 * - 终端只属于桌面 App：网页端不提供入口，后端只在 desktop 模式挂载终端接口；在别人的服务器上开 Shell 既不安全，体验也不如本机。
 * - `workbench-terminal-view.tsx` 懒加载 `@xterm/xterm`，按标签持久化的 `terminalId` 重新挂接仍存活的 PTY，缺失时才新建并立即回写绑定；标签首次可见后才挂接，避免隐藏宿主按默认列宽回放快照而错行。
 * - WebSocket 意外断开按退避重连，`onopen` 先 reset 再接收服务端环形缓冲快照，重连不叠出重复内容；输出滞后由服务端以 TryAgainLater 断开后走同一重连路径。重启先关闭旧 PTY 再新建。
 * - `terminal-font.ts` 从 `--font-mono` 剥离前置泛型 `monospace` 后，按「主等宽字体 → 本机已安装/内置按需加载的精简终端符号子集 `SymbolsNerdFontMono-Terminal.woff2` → 常见 Nerd Font → 系统符号/Emoji/CJK → 尾部 `ui-monospace, monospace`」组装终端字体栈，并在符号字体或系统字体就绪后清空字形缓存重绘，解决 Powerlevel10k / Starship 等终端图标显示缺字方块的问题；宿主内边距区与终端背景同色铺满工具条下方。
 * - `terminal-buffer-output.ts` 从 xterm.js 活动缓冲区尾部合并软换行并按行/字符预算提取可读片段，供未选中时一键「发送最近输出」到聊天输入框。
 * - `terminal-theme.ts` 只维护 ANSI 调色板，主题切换热更新而不重建会话。
 * - 沙箱/上限等后端拒绝以 `failure.code` 映射为本地化说明，视图不展示服务端 detail。
 *
 * L2 | 父级: features/conversation/shared/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/shared/index.ts（L2）
 */
export {};
