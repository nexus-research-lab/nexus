// INPUT: Host-selected desktop execution policy.
// OUTPUT: Stable policy marker carried in the runtime environment.
// POS: Host-only policy metadata; this marker is not a tool or sandbox escape grant.
package protocol

import (
	"encoding/json"
	"strings"
)

// NexusDesktopSandboxPolicyEnvName identifies a host-managed desktop sandbox policy
// across approval-mode changes. Client option assembly discards caller-supplied values.
const NexusDesktopSandboxPolicyEnvName = "NEXUS_RUNTIME_POLICY_DESKTOP_SANDBOX"

const (
	NexusConfigBrokerURLEnvName       = "NEXUSCFG_BROKER_URL"
	NexusConfigCapabilityTokenEnvName = "NEXUSCFG_CAPABILITY_TOKEN"
	NexusConfigCapabilityHeader       = "X-Nexus-Configuration-Capability"
)

const (
	// InterruptWithoutMessage marks the user's stop control; no stop text is
	// written into the result body.
	InterruptWithoutMessage = "__nexus_interrupt_without_message__"
	// InterruptHostControlWithoutMessage marks a host control stop (Goal pause,
	// automation cancel or timeout, Echo disable, Team remote cancel). Like a
	// user stop it writes no stop text, but it is never a user stop.
	InterruptHostControlWithoutMessage = "__nexus_interrupt_host_control__"
	// InterruptHostShutdown marks rounds cancelled by host exit; recovery treats
	// work interrupted this way as resumable. DM and Room also record it as the
	// failure reason of the root Attempts they settle on exit.
	InterruptHostShutdown = "host_shutdown"
	// WorkAttemptReasonHostControlStop is the root Attempt failure reason for a
	// host control stop, kept free of the internal sentinel above.
	WorkAttemptReasonHostControlStop = "host_control_stop"
)

// RuntimeCommandResultIdentity 是历史 nexus CLI invoke 输出中可与宿主 typed receipt
// 精确对账的候选身份。它本身不授权，也不能替代宿主 receipt。
type RuntimeCommandResultIdentity struct {
	Domain    string
	Action    string
	Operation string
	RequestID string
}

// ParseRuntimeCommandResultIdentity 只识别历史 CLI 的顶层 JSON envelope。调用方必须
// 再与当前 round 的 host-owned receipt 对账，不能信任任意 shell 输出自报的身份。
func ParseRuntimeCommandResultIdentity(values ...any) (RuntimeCommandResultIdentity, bool) {
	for _, value := range values {
		if identity, ok := parseRuntimeCommandResultIdentity(value); ok {
			return identity, true
		}
	}
	return RuntimeCommandResultIdentity{}, false
}

func parseRuntimeCommandResultIdentity(value any) (RuntimeCommandResultIdentity, bool) {
	switch typed := value.(type) {
	case map[string]any:
		identity := RuntimeCommandResultIdentity{
			Domain:    strings.TrimSpace(runtimeCommandResultString(typed["domain"])),
			Action:    strings.TrimSpace(runtimeCommandResultString(typed["action"])),
			Operation: strings.TrimSpace(runtimeCommandResultString(typed["operation"])),
			RequestID: strings.TrimSpace(runtimeCommandResultString(typed["request_id"])),
		}
		if identity.Action == "invoke" && identity.RequestID != "" &&
			(identity.Domain == "goal" || identity.Domain == "execution") &&
			identity.Operation != "" {
			return identity, true
		}
	case json.RawMessage:
		return parseRuntimeCommandResultIdentityJSON([]byte(typed))
	case []byte:
		return parseRuntimeCommandResultIdentityJSON(typed)
	case string:
		return parseRuntimeCommandResultIdentityJSON([]byte(strings.TrimSpace(typed)))
	}
	return RuntimeCommandResultIdentity{}, false
}

func parseRuntimeCommandResultIdentityJSON(raw []byte) (RuntimeCommandResultIdentity, bool) {
	if len(raw) == 0 || len(raw) > mutationResultJSONLimit {
		return RuntimeCommandResultIdentity{}, false
	}
	var decoded any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		return RuntimeCommandResultIdentity{}, false
	}
	return parseRuntimeCommandResultIdentity(decoded)
}

func runtimeCommandResultString(value any) string {
	result, _ := value.(string)
	return result
}
