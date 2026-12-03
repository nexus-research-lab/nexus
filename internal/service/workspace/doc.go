// Package workspace 提供 Agent workspace 的文件读写、上传与实时同步。
//
// L2 | 父级: internal/service（L1 见 AGENTS.md）
//
// 成员清单：
//   - delivery.go：显式交付文件的 owner/Agent 校验、confined-fd 普通文件验证与整批规范化；不扫描目录推断产出者。
//   - service.go / file.go / file_tree.go / memory.go / mutation.go / upload.go / path.go：Service、基于 confined-fd 的文件/单目录懒加载/有界搜索/批量 stat/记忆/条目/上传访问与路径；
//     单次文件正文读取有统一内存上限并返回稳定内容 revision，下载保留 fd 流式读取，
//     并为并发敏感的编辑提供不自动重放的条件写入；
//     文件修改只在任何落盘前已拒绝时返回可识别的 ErrMutationInvalid。
//   - files.go：Files——调用方已打开的文件根上的单目录列举、整文件读取、条件写入、记忆快照与记忆删除；
//     Agent 方法解析 Agent 后委托它并追加实时广播，项目工作目录与项目记忆目录（service/project）直接使用。
//   - agent.go / model.go / reveal.go：Agent workspace、模型、本机定位。
//   - initializer.go / initializer_*.go：workspace 初始化阶段、主 Agent 文件策略，
//     全局绑定/显式停用与 workspace 动态 Skill 的运行时投影，以及共享 nexusctl、
//     nexuscfg、Agent-facing nexus shim 的安全生成；nexus shim 在每次宿主启动时
//     刷新到同版本 host multicall，不在 Agent round 中从源码构建。
//   - platform_skills.go / host_skills*.go / host_skill_link_*.go / user_skills.go：平台、
//     桌面宿主与 owner 外部 Skill 源同步、宿主直接 Skill 及安全目录链接快照、
//     稳定根下的分 Skill 刷新与后台监听、
//     边界内原子目录替换及 Claude Code 兼容入口（nxs 与 Claude Code 共用）。
//   - live.go / live_*.go：非阻塞有界实时监听器（不在订阅时全仓读正文，按 200ms 节流增量广播并推送 dir_changed）。
//   - upload_dedupe.go：上传去重。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package workspace
