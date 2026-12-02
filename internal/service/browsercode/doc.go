// Package browsercode 是浏览器代码模式：模型写 JavaScript，在持久 goja 运行时里同步驱动浏览器。
//
// 宿主（工作台窗格或 Chrome 扩展）只需实现少量原语（Host）；元素编号、页面状态、遮挡检测与
// 事件驱动的稳定等待都由注入页面隔离世界的 page_runtime.js 完成，因此两个后端行为一致。
// 点击与键盘走宿主的可信输入，不在页面里伪造事件。
//
// L2 | 父级: internal/service（L1 见 AGENTS.md）
//
// 成员清单：
//   - runtime.go：Manager 与每键一个的持久运行时、串行执行、超时/取消打断、错误整理、动作后自动附带 state、输出截断。
//   - cell.go：REPL 改写（顶层 let/const/class 跨调用保留，含 await 的代码包成 async 并返回最后一个表达式）。
//   - helpers.go：注入运行时的全局函数（goto/state/click/type/press/scroll/js/waitFor/text/screenshot/cdp/sleep/print）与后端专属函数（extension 的 chrome/point，workbench 的 logs/close）。
//   - host.go：Host 原语接口、World、PageInfo、Attachment，以及 KeySpec/ParseKey（DOM key/code、Windows VK、macOS keyCode 一次解析）。
//   - page.go：通过隔离世界调用页面运行时的各操作与稳定等待（probe/settle）。
//   - page_runtime.js：页面内运行时：可见元素编号（WeakRef）、新元素标记、遮挡检测、输入/选择/滚动/文本提取。
//   - runtime_test.go、cell_test.go：伪宿主下的 REPL 语义、动作/错误/超时、按键解析回归。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package browsercode
