// Package agent 提供 Agent 业务能力：CRUD、独立业务标签、运行时提示词构建、workspace/skills 就绪。
//
// L2 | 父级: internal/service（L1 见 AGENTS.md）
//
// 成员清单：
//   - service.go / crud.go / creation_request.go / deletion_coordination.go / update_reconciliation.go / ready.go /
//     skills.go / workspace.go：Service、分阶段 Agent 更新、跨域删除协调、Skill
//     全局启用与 workspace 停用列的独立原子更新、runtime_version CAS 与计数；删除先
//     提交数据库身份撤销，再由 app 协调 Channel 与全部 DM/Room runtime 墓碑撤销，
//     后置失败显式返回 reconcile 状态；更新在主写入提交后发生的投影失败也保留
//     committed 证据；删除前的控制面拒绝使用稳定 sentinel，
//     Handler 不解析错误文案判断提交事实。带 creation_request_id 的创建先持久
//     owner-scoped reservation，再以 workspace stage/claim fence 和同事务 Agent 回执提交实现 exact 恢复；
//     无 request ID 调用保留旧语义。
//   - contacts.go：同 owner 普通 Agent 的双向联系人、别名与直聊 Room 绑定。
//   - prompt_build.go：BuildRuntimePrompt / BuildResidentPrompt 运行时附加提示词、默认模板、显式文件交付与主智能体委派边界；
//     主智能体共用 prompt_main_agent.md，主窗口追加 prompt_main_window.md（前厅分流：秒回小事、耗时工作开后台线程、线程回报只报结论、定时），
//     主窗口线程追加 prompt_main_thread.md（与项目线程共享核心约定，去掉项目目录与项目指令段落，写主智能体个人记忆），
//     项目协调者追加 prompt_project_coordinator.md（就地干活、线程、指令与信任、进度清单、项目记忆、定时），
//     项目线程追加 prompt_project_thread.md（不寒暄直接开工、只做本线程的事、同事消息不算批准、进度清单与回复额度、不提内部机制、
//     与协调者和其他线程往来、改标题、写项目记忆、办完收尾）；
//     主窗口另有 prompt_main_window_base.md（MainWindowBasePrompt）替换 nxs 内置的编码型底座，记忆与环境等动态段照常；线程与项目对话仍用内置底座；
//     workspace AGENTS.md 与 USER/SOUL/TOOLS.md 经 WorkspaceInstructions 点名交给 nxs 指令加载（按进程冻结），
//     不进 system prompt；非 nxs runtime 退回逐轮渲染。
//   - repository.go / factory_record.go：持久化、默认平台 Skill 引用与记录构造。
//   - emotion_state.go / runtime_settings.go：带 Agent scope 锁与 version CAS 的 runtime 情绪态及 nxs 非敏感主模型 settings 投影（不含权限模式，并移除项目 settings 中的 defaultMode）；owner 后台模型只在 bridge 启动环境中投影。
//   - policy_name.go / scope_owner.go / workspace_path.go：命名策略、归属与 workspace 路径。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package agent
