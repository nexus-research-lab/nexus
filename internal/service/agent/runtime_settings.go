// INPUT: Agent 权威配置与受限 workspace 文件根。
// OUTPUT: nxs 可独立读取的非敏感项目 settings 投影。
// POS: Agent settings 投影；权限模式不进入文件，由宿主每次启动显式传给 runtime。
package agent

import (
	"encoding/json"
	"errors"
	"os"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

const runtimeSettingsRelativePath = ".nexus/settings.json"

// EnsureRuntimeSettingsProjection 幂等同步 Agent 的非敏感运行配置。
func EnsureRuntimeSettingsProjection(agentValue protocol.Agent) error {
	workspacePath := strings.TrimSpace(agentValue.WorkspacePath)
	if workspacePath == "" {
		return errors.New("Agent workspace 不能为空")
	}
	root, err := confinedfs.Open(workspacePath)
	if err != nil {
		return err
	}
	defer root.Close()
	return ensureRuntimeSettingsProjectionAt(root, agentValue)
}

func ensureRuntimeSettingsProjectionAt(
	root *confinedfs.Root,
	agentValue protocol.Agent,
) error {
	settings, err := readRuntimeSettingsProjectionAt(root)
	if err != nil {
		return err
	}
	original, err := json.Marshal(settings)
	if err != nil {
		return err
	}

	projectAgentRuntimeSettings(settings, agentValue)
	projectDefaultMemorySettings(settings)
	updated, err := json.Marshal(settings)
	if err != nil {
		return err
	}
	if string(original) == string(updated) {
		return nil
	}
	return writeRuntimeSettingsProjectionAt(root, settings)
}

// LoadRuntimeSettingsProjection 从受限 workspace 根读取 nxs settings。
func LoadRuntimeSettingsProjection(workspacePath string) (map[string]any, error) {
	root, err := confinedfs.Open(workspacePath)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	return readRuntimeSettingsProjectionAt(root)
}

func ensureRuntimeVisionSettingsProjectionAt(
	root *confinedfs.Root,
	providerRef string,
	model string,
) error {
	settings, err := readRuntimeSettingsProjectionAt(root)
	if err != nil {
		return err
	}
	original, err := json.Marshal(settings)
	if err != nil {
		return err
	}
	runtimeSettings := objectSetting(settings, "runtime")
	visionSettings := objectSetting(runtimeSettings, "vision")
	setOptionalString(visionSettings, "providerRef", providerRef)
	setOptionalString(visionSettings, "model", model)
	if len(visionSettings) == 0 {
		delete(runtimeSettings, "vision")
	} else {
		runtimeSettings["vision"] = visionSettings
	}
	settings["runtime"] = runtimeSettings
	updated, err := json.Marshal(settings)
	if err != nil {
		return err
	}
	if string(original) == string(updated) {
		return nil
	}
	return writeRuntimeSettingsProjectionAt(root, settings)
}

func readRuntimeSettingsProjectionAt(root *confinedfs.Root) (map[string]any, error) {
	payload, err := root.ReadFile(runtimeSettingsRelativePath)
	if err != nil {
		if os.IsNotExist(err) {
			return map[string]any{}, nil
		}
		return nil, err
	}
	if len(strings.TrimSpace(string(payload))) == 0 {
		return map[string]any{}, nil
	}
	settings := map[string]any{}
	if err = json.Unmarshal(payload, &settings); err != nil {
		return nil, err
	}
	return settings, nil
}

func projectAgentRuntimeSettings(settings map[string]any, agentValue protocol.Agent) {
	// 权限模式的权威在宿主：每次启动按会话/任务/Agent 解析后显式传给 runtime。
	// 项目 settings 不保存第二份默认值，以免旧 runtime 用它覆盖显式选择。
	if permissions, ok := settings["permissions"].(map[string]any); ok {
		delete(permissions, "defaultMode")
	}
	runtimeSettings := objectSetting(settings, "runtime")
	runtimeSettings["managedBy"] = "nexus"
	runtimeSettings["version"] = 1
	setOptionalString(runtimeSettings, "providerRef", agentValue.Options.Provider)
	setOptionalString(runtimeSettings, "model", agentValue.Options.Model)
	// 后台模型属于 owner 偏好，可能与 Agent 主模型不同；由宿主在每次启动
	// bridge 时按当前选择写入环境，不能在 workspace 固化成旧的 Agent 模型。
	delete(runtimeSettings, "backgroundModel")
	settings["runtime"] = runtimeSettings
}

func projectDefaultMemorySettings(settings map[string]any) {
	memorySettings := objectSetting(settings, "memory")
	setDefault(memorySettings, "enabled", true)
	setDefault(memorySettings, "extractionEnabled", true)
	summarySettings := objectSetting(memorySettings, "summary")
	setDefault(summarySettings, "enabled", true)
	memorySettings["summary"] = summarySettings
	dreamSettings := objectSetting(memorySettings, "dream")
	setDefault(dreamSettings, "enabled", true)
	// 托管 Agent 每小时最多整理一次（nxs 默认 24h 对齐 cc）；会话数门槛仍由 nxs 默认值把关。
	setDefault(dreamSettings, "minHours", 1)
	memorySettings["dream"] = dreamSettings
	settings["memory"] = memorySettings
}

func objectSetting(settings map[string]any, key string) map[string]any {
	if current, ok := settings[key].(map[string]any); ok {
		return current
	}
	return map[string]any{}
}

func setDefault(settings map[string]any, key string, value any) {
	if _, exists := settings[key]; !exists {
		settings[key] = value
	}
}

func setOptionalString(settings map[string]any, key string, value string) {
	value = strings.TrimSpace(value)
	if value == "" {
		delete(settings, key)
		return
	}
	settings[key] = value
}

func writeRuntimeSettingsProjectionAt(
	root *confinedfs.Root,
	settings map[string]any,
) error {
	payload, err := json.MarshalIndent(settings, "", "  ")
	if err != nil {
		return err
	}
	return root.WriteFileAtomic(
		runtimeSettingsRelativePath,
		append(payload, '\n'),
		agentWorkspaceFileMode(0o600),
	)
}

// EnsureRuntimeSettingsProjection 在 owner workspace fd 内同步运行时配置。
func (s *Service) EnsureRuntimeSettingsProjection(agentValue protocol.Agent) error {
	root, err := s.openAgentWorkspace(agentValue, false)
	if err != nil {
		return err
	}
	defer root.Close()
	return ensureRuntimeSettingsProjectionAt(root, agentValue)
}

// EnsureRuntimeVisionSettingsProjection 在 owner workspace fd 内同步视觉路由。
func (s *Service) EnsureRuntimeVisionSettingsProjection(
	agentValue protocol.Agent,
	providerRef string,
	model string,
) error {
	root, err := s.openAgentWorkspace(agentValue, false)
	if err != nil {
		return err
	}
	defer root.Close()
	return ensureRuntimeVisionSettingsProjectionAt(root, providerRef, model)
}

// LoadRuntimeSettingsProjection 从 owner workspace fd 读取运行时配置。
func (s *Service) LoadRuntimeSettingsProjection(
	agentValue protocol.Agent,
) (map[string]any, error) {
	root, err := s.openAgentWorkspace(agentValue, false)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	return readRuntimeSettingsProjectionAt(root)
}
