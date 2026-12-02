// Package terminal 提供绑定 Agent workspace 与 owner 作用域的交互式 PTY 终端会话管理。
// 终端只属于桌面 App：HTTP/WS 入口仅在 desktop 模式 + loopback 监听 + 宿主会话 token 时挂载，网页部署不提供在服务器上开 Shell 的能力。
//
// L2 | 父级: internal/service（L1 见 AGENTS.md）
//
// 成员清单：
//   - model.go：终端会话投影、创建参数与只读输出快照模型。
//   - ring_buffer.go：256 KiB 有界环形回放缓冲，用于工作台折叠恢复、WS 重连回放与 Agent 只读输出感知。
//   - output_sanitize.go：剥离 ANSI/OSC/DCS 控制序列、还原 CSI K / \r / \b 行编辑并按行数与字节预算截取尾部纯文本。
//   - pty.go / pty_unix.go / pty_windows.go：跨平台 PTY 进程抽象（Unix creack/pty 登录 shell + 进程组回收，Windows ConPTY + Job Object 回收）；
//     子进程环境只取白名单变量（HOME/PATH/locale 等），宿主凭据、数据库与 Provider 密钥不得进入终端。
//   - service.go：DesktopHostAllowed 本机桌面宿主持久门禁、owner 隔离、confinedfs cwd 边界校验、沙箱门禁
//     （workspace isolation 为 audit/enforce 或桌面沙箱偏好开启/读取失败时一律拒绝，终端无法提供同等隔离）、
//     ReadOutput 只读输出快照查询、每 owner 并发上限（6，含创建中预留）、慢订阅者断开（由前端重连回放）、
//     已退出会话保留 5 分钟、无挂载会话空闲 12 小时回收与关闭全量回收。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package terminal
