// INPUT: Agent workspace 根（<workspaceRoot>/<owner>/workspace/<agent>）。
// OUTPUT: 删除托管 workspace `.nexus/settings.json` 与 `.nexus/settings.local.json` 中遗留的
// permissions.defaultMode，保留 allow/ask/deny 等其他设置。
// POS: 一次性尽力迁移，先于任何 runtime 启动执行；权限模式只由宿主显式传入 runtime。
package migration

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
)

// 旧版本或模型经 Config 工具写入的默认权限会被旧 nxs 当成高于宿主显式选择的值。
var workspacePermissionDefaultFiles = []string{"settings.json", "settings.local.json"}

func removeWorkspacePermissionDefaults(migrationContext workspaceFileMigrationContext) (int, error) {
	owners, err := directChildDirectories(migrationContext.workspaceRoot)
	if err != nil {
		return 0, err
	}
	changed := 0
	var errs []error
	for _, owner := range owners {
		agents, err := directChildDirectories(filepath.Join(owner, "workspace"))
		if err != nil {
			errs = append(errs, err)
			continue
		}
		for _, agentWorkspace := range agents {
			count, err := removeAgentPermissionDefaults(agentWorkspace)
			changed += count
			if err != nil {
				errs = append(errs, err)
			}
		}
	}
	return changed, errors.Join(errs...)
}

func removeAgentPermissionDefaults(agentWorkspace string) (int, error) {
	ok, err := isRealDirectory(filepath.Join(agentWorkspace, ".nexus"))
	if err != nil || !ok {
		return 0, err
	}
	workspace, err := confinedfs.Open(agentWorkspace)
	if err != nil {
		return 0, fmt.Errorf("打开 Agent workspace %q: %w", agentWorkspace, err)
	}
	defer workspace.Close()
	settingsRoot, err := workspace.OpenRootNoSymlink(".nexus")
	if err != nil {
		return 0, fmt.Errorf("打开 Agent settings 目录 %q: %w", agentWorkspace, err)
	}
	defer settingsRoot.Close()
	changed := 0
	var errs []error
	for _, name := range workspacePermissionDefaultFiles {
		removed, err := removePermissionDefaultAt(settingsRoot, name)
		if err != nil {
			errs = append(errs, fmt.Errorf("清理 %q 的默认权限: %w", filepath.Join(agentWorkspace, ".nexus", name), err))
		}
		if removed {
			changed++
		}
	}
	return changed, errors.Join(errs...)
}

// removePermissionDefaultAt 只删除 permissions.defaultMode；无法解析的文件原样保留，
// 由 runtime 自身报告，迁移不替用户修复或重排其他设置。
func removePermissionDefaultAt(root *confinedfs.Root, name string) (bool, error) {
	info, err := root.Lstat(name)
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !info.Mode().IsRegular() {
		return false, nil
	}
	original, err := root.ReadFile(name)
	if err != nil {
		return false, err
	}
	var settings map[string]any
	if json.Unmarshal(original, &settings) != nil {
		return false, nil
	}
	permissions, ok := settings["permissions"].(map[string]any)
	if !ok {
		return false, nil
	}
	if _, exists := permissions["defaultMode"]; !exists {
		return false, nil
	}
	delete(permissions, "defaultMode")
	payload, err := json.MarshalIndent(settings, "", "  ")
	if err != nil {
		return false, err
	}
	replaced, err := root.WriteFileAtomicIfContent(name, append(payload, '\n'), original, info.Mode().Perm())
	if err != nil {
		return false, err
	}
	if !replaced {
		return false, errors.New("settings 在迁移期间被修改，下次启动重试")
	}
	return true, nil
}
