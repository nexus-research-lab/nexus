// Package workspaceisolation 把 owner 路径策略统一投影到 nxs/Claude Hook。
// Linux enforce 模式只把普通 Agent 的 bridge 进程入口切到 root-owned launcher；
// 主智能体保留宿主身份与 owner-scoped nexusctl，Hook 允许当前 owner 的完整
package workspaceisolation
