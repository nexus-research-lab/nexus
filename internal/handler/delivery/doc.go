// Package delivery 提供主窗口「产出」面板的 HTTP handler。
//
// L2 | 父级: internal/handler（L1 见 AGENTS.md）
//
// 只按当前 owner 调用 service/delivery 并写出结果；失败以 FailureCore 写出稳定 code（delivery.request_failed）。
//
// 成员清单：
//   - handlers.go：列出主窗口与主窗口后台线程交付过的文件。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package delivery
