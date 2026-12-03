// Package clientopts 组装 SDK runtime client 的启动选项、provider、MCP servers 与环境。
// macOS nxs 完全访问保留严格 MCP 与宿主模式切换标记，不装配 OS 沙箱或沙箱网络准入。
//
// L2 | 父级: internal/runtime（L1 见 AGENTS.md）
//
// 成员清单：
//   - agent_client.go / runtime_env.go：client 选项、nxs/Claude
//     Skill 动态发现与显式停用投影、主模型配置解析、同 Provider 后台进度模型回退、最小 provider 协议环境（nxs 直接用 NEXUS_API_PROVIDER=responses 且经 --model 传模型）、
//     按当前平台与 runtime 最小化投影 owner 目录边界（其余跨平台目录、可由 HOME/CWD 推导的 XDG_*/WORKSPACE_PATH/NEXUS_MEMORY_DIR 及宿主内部元数据统一经 bridge Options.UnsetEnv 移除，保持默认继承以保留开发工具链；NEXUS_RUNTIME_SCOPE_MODE 仅在主智能体授权 nexusctl 时注入）、
//     经 initialize.runtime_config（runtime_config_v1）下发 nxs 非敏感行为配置、nexuscfg / Agent-facing nexus
//     网页检索默认预授权（保留显式范围与 deny）、physical-round capability、Provider 结果与 profile。
//   - nxs 子智能体定义固定注入，宿主控制路径隐藏原生 Agent schema，不随派生改变工具面。
//   - 辅助视觉配置不可用时经 Options.UnsetEnv 清理旧环境，不写入空占位也不阻断主模型启动；有效图片路径由 runtime 判定。
//   - 单条 runtime JSON 消息上限固定为 32 MiB，容纳 CUA 16 MiB PNG 的 Base64 与观察元数据；不使用 bridge 默认 1 MiB。
//   - mcp_servers.go：严格解析 Agent 持久化 stdio/http/sse MCP 配置并在禁止覆盖内建及 GitHub 等 Connector 托管名称的前提下合并。
//   - web_search.go：runtime 自有的 WebSearch 配置序列化（供 runtime_config_v1 与运行期热更新共用）。
//   - log_runtime.go：runtime 启动 Info 摘要（含 unset 计数与 RuntimeConfig 存在性）与 Debug 详表日志选项、诊断事件脱敏。
//   - desktop_host_paths.go：受限 macOS/Windows 会话由宿主状态根生成 app 整树禁止写入、Skill 投影以外 app 条目禁止读取的词法/物理规则，额外保护状态根 sidecar 身份记录、本机 Control 目录与用户凭据位置；nxs 使用文件沙箱，Claude 使用原生命令沙箱与 Read/Edit，Full Access 不提供隔离保证。
//   - desktop_sandbox.go：实验桌面执行策略装配，分别要求命令、原生 Read/Write/Edit、Glob/Grep、本地图片、远程图片网络、macOS 显式 HTTP/SSE MCP 端点网络、Notebook、Skill、指令/compact 文件读取与受控设置写入能力，区分 Skill 读取根与显式写入挂载，保留 Full Access 路径。
//   - session_workspace.go：会话级运行环境覆盖（Project 协调者等）的唯一投影点：cwd、只读/可写授权根、记忆目录环境（nxs 用 NEXUS_MEMORY_DIR，Claude Code 用 CLAUDE_CODE_REMOTE_MEMORY_DIR）与人设改走附加提示词；没有覆盖时回落到 Agent workspace。
//   - runtime_admission.go：认证转场到 Agent runtime admission 与强隔离要求的动态依赖边界。
//   - desktop_sandbox_darwin_test.go：显式 opt-in 的 macOS 真实第三方 Provider、MCP 与升级回归；不属于普通测试或发布验收。
//   - desktop_sandbox_command_test.go：显式 nxs 的 macOS/Windows 命令边界验收；脚本化模型夹具驱动真实 Bash/PowerShell，断言 TMPDIR/workspace 可写、app 树与凭据位置被拒绝。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
// auto 原样传给两种运行时；bridge 协商 nxs 能力并确认 Claude 原生模式。
// RequireProjectFiles 与其余桌面文件要求共同进入启动选项，不从旧上下文能力推断项目定义覆盖。
// RequireManagedPolicy 要求固定托管来源与执行前完整性，不推断普通配置或凭据已收口。
// RequireSettingsFiles 确认普通配置的受限读取和完整快照，凭据隔离与原子持久化仍独立验收。
// RequireSettingsWrites 确认 Config 更新复用同一受检来源并在写后强制替换 runtime；跨进程事务和持久回执仍独立验收。
// nxs Provider 与 AutoDream 唤醒的宿主所有权在所有环境合并后固定；ExtraEnv/ConfigurationEnv 不能撤销。
// macOS 的持久化与 Connector MCP 认证 helper 由独立必需执行能力接纳，端点授权不扩张 helper 网络。
// macOS stdio MCP 通过 RequireMCPStdio 独立要求受限进程，纳入替换指纹与有效策略回执。
// desktop_windows_resources.go 在用户 runtime/tmp/sandbox 下按 workspace 标识准备不重叠的无租约 scratch，Windows MXC 仍收到显式资源策略。
package clientopts
