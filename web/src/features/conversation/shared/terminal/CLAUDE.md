# terminal/ - 工作台交互式 PTY 终端

## 职责边界

- `workbench-terminal-view.tsx`：基于 `@xterm/xterm` + `FitAddon` + `WebLinksAddon` + `SearchAddon` 的交互式终端视图，经 `React.lazy` 懒加载接入工作台，不进入聊天首屏主分块。
- `terminal-theme.ts`：将 Nexus `light` / `dark` / `rain` 三主题映射为终端 ANSI 配色方案。
- 后端 PTY 会话创建/关闭/WS 地址由 `lib/api/agent/terminal-api.ts` 持有；收起工作台仅视觉隐藏并保持 WebSocket 与进程存活，显式关闭标签页才调用 DELETE 回收后端 PTY 进程。
