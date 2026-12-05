// INPUT: 已认证 WebSocket 对某个 runtime tool permission request 的人工允许。
// OUTPUT: 可由业务控制面记录的一次性批准意图，不包含可由模型生成的 bearer token。
// POS: runtime permission 与高风险业务写入之间的最小可信桥接契约。
package permission

import (
	"context"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/secretinput"
	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
)

// HumanToolApproval 是服务端从 pending request 固化的人工批准上下文。
type HumanToolApproval struct {
	PermissionRequestID      string
	ToolName                 string
	ToolInput                map[string]any
	ConfigurationSecrets     map[string]string
	ConfigurationSecretSlots []secretinput.Slot
	RuntimeSessionKey        string
	DispatchSessionKey       string
	Route                    RouteContext
	ExpiresAt                time.Time
}

// HumanToolApprovalRecorder 在 runtime 返回 allow 之前记录业务侧的一次性批准。
type HumanToolApprovalRecorder interface {
	RecordHumanToolApproval(context.Context, HumanToolApproval) error
}

func isRecordedHumanApprovalTool(toolName string, toolInput map[string]any) bool {
	if MatchesToolLeaf(toolName, "apply_nexus_configuration_change") {
		return true
	}
	return MatchesToolLeaf(toolName, "connector_authorization") &&
		textutil.AnyString(toolInput["action"]) == "start"
}

// MatchesToolLeaf 判断工具名是否为指定 leaf 名或带命名空间分隔符的后缀匹配。
func MatchesToolLeaf(toolName string, leaf string) bool {
	toolName = strings.TrimSpace(toolName)
	if toolName == leaf {
		return true
	}
	for _, separator := range []string{"__", ".", "/"} {
		if strings.HasSuffix(toolName, separator+leaf) {
			return true
		}
	}
	return false
}

// ClampApprovalExpiry 将人工批准有效期收敛到 (now, now+maxLifetime] 区间内。
func ClampApprovalExpiry(now time.Time, requested time.Time, maxLifetime time.Duration) (time.Time, bool) {
	expiresAt := requested.UTC()
	maximumExpiry := now.Add(maxLifetime)
	if expiresAt.IsZero() || expiresAt.After(maximumExpiry) {
		expiresAt = maximumExpiry
	}
	return expiresAt, expiresAt.After(now)
}
