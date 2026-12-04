package protocol

import "time"

// DeliveryView 是主窗口「产出」面板的一项：智能体交付过的一个文件。
// Path 相对 AgentID 的 workspace；ThreadID / ThreadTitle 只在交付来自主窗口的后台线程时非空。
type DeliveryView struct {
	Path        string    `json:"path"`
	AgentID     string    `json:"agent_id"`
	DeliveredAt time.Time `json:"delivered_at"`
	ThreadID    string    `json:"thread_id,omitempty"`
	ThreadTitle string    `json:"thread_title,omitempty"`
}
