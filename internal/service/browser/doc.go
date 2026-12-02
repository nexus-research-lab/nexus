// Package browser 管理 Nexus 浏览器扩展连接、会话标签页归属与命令回执。
//
// L2 | 父级: internal/service（L1 见 AGENTS.md）
//
// 成员清单：
//   - service.go：按 Chrome 配置实例并存的多扩展连接（协议 7）与焦点驱动的默认配置、Session 绑定配置的命令路由、连接身份校验、命令总预算与取消、持久化阶段诊断及执行健康、并发请求路由、扩展代次与不透明标签页引用栅栏、标签页事件同步、子标签页继承、按 Session/round 隔离和收尾的多标签页状态、坐标级真实输入与其他 action 的输入校验（含 evaluate 的 page/isolated world）。
//   - host.go：把扩展映射为代码模式的 browsercode.Host（导航、隔离世界求值、可信鼠标/键盘、截图、CDP），并提供 chrome(action, params) 白名单透传标签页管理、下载、上传、网络等扩展专属能力。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package browser
