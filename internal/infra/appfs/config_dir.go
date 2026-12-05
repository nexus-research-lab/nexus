package appfs

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
)

const nexusConfigDirEnvName = "NEXUS_CONFIG_DIR"
const NexusStateRootEnvName = "NEXUS_STATE_ROOT"
const NexusPreviousStateRootEnvName = "NEXUS_PREVIOUS_STATE_ROOT"

// StateRoot 返回 Nexus 的统一持久化状态根。
//
// NEXUS_STATE_ROOT 是新的宿主配置；NEXUS_CONFIG_DIR 作为旧版本兼容回退。
func StateRoot() string {
	value := strings.TrimSpace(os.Getenv(NexusStateRootEnvName))
	if value == "" {
		value = strings.TrimSpace(os.Getenv(nexusConfigDirEnvName))
	}
	if value == "" {
		return resolveDefaultConfigDir()
	}
	return normalizeStateRoot(value)
}

// RebaseStateRootPath 把旧状态根内的绝对路径映射到新状态根。
func RebaseStateRootPath(value string, previousRoot string, currentRoot string) (string, bool) {
	value = filepath.Clean(strings.TrimSpace(value))
	previousRoot = filepath.Clean(strings.TrimSpace(previousRoot))
	currentRoot = filepath.Clean(strings.TrimSpace(currentRoot))
	if value == "." || previousRoot == "." || currentRoot == "." || !filepath.IsAbs(value) {
		return value, false
	}
	equalPath := func(left string, right string) bool {
		if runtime.GOOS == "windows" {
			return strings.EqualFold(left, right)
		}
		return left == right
	}
	if equalPath(value, previousRoot) {
		return currentRoot, true
	}
	relative, err := filepath.Rel(previousRoot, value)
	if err != nil || relative == "." || relative == ".." ||
		strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return value, false
	}
	return filepath.Join(currentRoot, relative), true
}

// AppDir 返回 Nexus 宿主控制面目录。
func AppDir() string {
	return filepath.Join(StateRoot(), "app")
}

// UsersRoot 返回所有用户数据根。
func UsersRoot() string {
	return filepath.Join(StateRoot(), "users")
}

// UserDataRoot 返回指定用户的数据根。
func UserDataRoot(ownerUserID string) string {
	return UserDataRootAt(StateRoot(), ownerUserID)
}

// UserDataRootAt 返回指定状态根下的用户数据根。
func UserDataRootAt(stateRoot string, ownerUserID string) string {
	return filepath.Join(filepath.Clean(stateRoot), "users", UserPathSegment(ownerUserID))
}

// UserPathSegment 将用户标识转换为可安全拼接到路径中的单一路径段。
func UserPathSegment(ownerUserID string) string {
	return safePathSegment(ownerUserID)
}

// UserRuntimeRoot 返回指定用户的 runtime 根。
func UserRuntimeRoot(ownerUserID string) string {
	return UserRuntimeRootAt(StateRoot(), ownerUserID)
}

// UserRuntimeRootAt 返回指定状态根下的用户 runtime 根。
func UserRuntimeRootAt(stateRoot string, ownerUserID string) string {
	return filepath.Join(UserDataRootAt(stateRoot, ownerUserID), "runtime")
}

// UserStateRoot 返回指定用户由 Nexus 管理、同 owner runtime 可读写的状态根。
func UserStateRoot(ownerUserID string) string {
	return UserStateRootAt(StateRoot(), ownerUserID)
}

// UserStateRootAt 返回指定状态根下的用户状态根。
func UserStateRootAt(stateRoot string, ownerUserID string) string {
	return filepath.Join(UserDataRootAt(stateRoot, ownerUserID), "state")
}

// UserRoomRootAt 返回指定状态根下的用户 Room 状态根。
func UserRoomRootAt(stateRoot string, ownerUserID string) string {
	return filepath.Join(UserStateRootAt(stateRoot, ownerUserID), "rooms")
}

// UserWorkspaceRoot 返回指定用户的 workspace 根。
func UserWorkspaceRoot(ownerUserID string) string {
	return UserWorkspaceRootAt(StateRoot(), ownerUserID)
}

// UserWorkspaceRootAt 返回指定状态根下的用户 workspace 根。
func UserWorkspaceRootAt(stateRoot string, ownerUserID string) string {
	return filepath.Join(UserDataRootAt(stateRoot, ownerUserID), "workspace")
}

// UserRoomAssetsRootAt 返回指定状态根下的用户 Room 公共资产根。
func UserRoomAssetsRootAt(stateRoot string, ownerUserID string) string {
	return filepath.Join(UserWorkspaceRootAt(stateRoot, ownerUserID), ".rooms")
}

// UserProjectWorkRoot 返回服务端部署里 Project 工作目录的可选根：owner workspace 下的 `.projects/`。
// 放在 workspace 内，Linux 隔离下 runtime cwd 才属于当前 owner；点前缀与 `.rooms` 一样不与 Agent 目录冲突。
func UserProjectWorkRoot(ownerUserID string) string {
	return filepath.Join(UserWorkspaceRoot(ownerUserID), ".projects")
}

// UserProjectStateRoot 返回 owner 全部 Project 状态目录（记忆、附加上下文）的父目录。
func UserProjectStateRoot(ownerUserID string) string {
	return filepath.Join(UserStateRoot(ownerUserID), "projects")
}

// EnsureUserRuntimeLayout 创建用户级 runtime 必需目录。
func EnsureUserRuntimeLayout(ownerUserID string) error {
	return EnsureUserRuntimeLayoutAt(StateRoot(), ownerUserID)
}

// EnsureUserRuntimeLayoutAt 在指定状态根创建用户级 runtime 必需目录。
func EnsureUserRuntimeLayoutAt(stateRoot string, ownerUserID string) error {
	stateRoot = filepath.Clean(strings.TrimSpace(stateRoot))
	if err := os.MkdirAll(stateRoot, 0o700); err != nil {
		return err
	}
	root, err := confinedfs.Open(stateRoot)
	if err != nil {
		return err
	}
	defer root.Close()
	runtimeRelative := filepath.ToSlash(filepath.Join(
		"users",
		UserPathSegment(ownerUserID),
		"runtime",
	))
	for _, suffix := range []string{"", "projects", "home", "cache", "logs", "tmp"} {
		relative := runtimeRelative
		if suffix != "" {
			relative = filepath.ToSlash(filepath.Join(relative, suffix))
		}
		child, openErr := root.OpenOrCreateRootNoSymlink(
			relative,
			RuntimeCollaborativeDirectoryMode(0o700),
		)
		if openErr != nil {
			return openErr
		}
		if closeErr := child.Close(); closeErr != nil {
			return closeErr
		}
	}
	return nil
}

func resolveDefaultConfigDir() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return filepath.Clean(filepath.Join(".", ".nexus"))
	}
	return filepath.Join(home, ".nexus")
}

// RuntimeCLIBinDir 返回 nexusctl/nexuscfg shim 的宿主目录。
//
// workspace 初始化器每次启动重写 shim，runtime 环境把它前置到 PATH 并作为默认命令路径。
func RuntimeCLIBinDir() string {
	return filepath.Join(AppDir(), "bin")
}

// PlatformSkillRoot 返回平台托管 Skill 的全局兼容根目录。
//
// 该目录同时提供 .agents/skills 与 .claude/skills 两个入口，分别供 nxs
// 和 Claude Code 运行时发现同一份平台 Skill 文件。
func PlatformSkillRoot() string {
	return filepath.Join(StateRoot(), "skills-public", "platform-skills")
}

// HostSkillRoot 返回桌面用户 ~/.agents/skills 的全局兼容根目录。
//
// 源目录只扫描行业标准的 ~/.agents/skills；该内部投影同时提供
// .agents/skills 与 .claude/skills，避免为每个 Agent 复制同一份文件。
func HostSkillRoot() string {
	return filepath.Join(StateRoot(), "skills-public", "host-skills")
}

func normalizeStateRoot(path string) string {
	clean := filepath.Clean(ExpandHomePath(path))
	parent := filepath.Dir(clean)
	if (filepath.Base(clean) == "app" || filepath.Base(clean) == "config") &&
		filepath.Base(parent) == ".nexus" {
		return parent
	}
	return clean
}

func safePathSegment(value string) string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return "__system__"
	}
	var builder strings.Builder
	for _, character := range trimmed {
		switch {
		case character >= 'a' && character <= 'z',
			character >= 'A' && character <= 'Z',
			character >= '0' && character <= '9',
			character == '-', character == '_', character == '.', character == '@':
			builder.WriteRune(character)
		default:
			builder.WriteByte('_')
		}
	}
	sanitized := builder.String()
	if sanitized == "" {
		return "__system__"
	}
	if sanitized == "." || sanitized == ".." ||
		sanitized != trimmed || strings.HasSuffix(sanitized, ".") ||
		isReservedWindowsPathSegment(sanitized) {
		sum := sha256.Sum256([]byte(trimmed))
		return sanitized + "-" + hex.EncodeToString(sum[:4])
	}
	return sanitized
}

func isReservedWindowsPathSegment(value string) bool {
	upper := strings.ToUpper(strings.TrimRight(value, " ."))
	if dot := strings.IndexByte(upper, '.'); dot >= 0 {
		upper = upper[:dot]
	}
	switch upper {
	case "CON", "PRN", "AUX", "NUL",
		"COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
		"LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9":
		return true
	default:
		return false
	}
}

// ExpandHomePath 展开路径前导的 ~ / ~/ / ~\ 为当前用户主目录。
func ExpandHomePath(path string) string {
	value := strings.TrimSpace(path)
	switch {
	case value == "~":
		if home, err := os.UserHomeDir(); err == nil && strings.TrimSpace(home) != "" {
			return home
		}
	case strings.HasPrefix(value, "~/"), strings.HasPrefix(value, `~\`):
		if home, err := os.UserHomeDir(); err == nil && strings.TrimSpace(home) != "" {
			relative := strings.TrimLeft(value[2:], `/\`)
			relative = strings.ReplaceAll(relative, `\`, "/")
			return filepath.Join(home, filepath.FromSlash(relative))
		}
	}
	return value
}
