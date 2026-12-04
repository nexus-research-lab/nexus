// Package channels 编排 IM 通道的入站、路由、账号配置、登录与配对。
// IM 绑定群聊时，外部消息以“外部用户”身份公开发进群聊并 @ 绑定 Agent，走普通 Room 公区轮次（app 可见、流式）；
// 该根轮次内绑定 Agent 及被 @ 接手成员的公开最终回复都由宿主按 message_id 去重回传，接手成员带署名；
package channels
