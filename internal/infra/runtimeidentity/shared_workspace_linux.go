//go:build linux

package runtimeidentity

import (
	"errors"
	"fmt"
	"path/filepath"
	"strings"

	"golang.org/x/sys/unix"
)

func ensureSharedWorkspace(
	config launcherConfig,
	current *registry,
	workspaceID string,
	root string,
) (*sharedWorkspace, bool, error) {
	workspaceID = strings.TrimSpace(workspaceID)
	if workspaceID == "" || len(workspaceID) > 128 {
		return nil, false, errors.New("shared workspace id 无效")
	}
	root, err := canonicalExistingOrPendingPath(root)
	if err != nil {
		return nil, false, err
	}
	sharedRoot, err := canonicalExistingOrPendingPath(filepath.Join(config.StateRoot, "shared-workspaces"))
	if err != nil {
		return nil, false, err
	}
	sharedFD, err := ensureDirectoryNoSymlink(sharedRoot, 0o751)
	if err != nil {
		return nil, false, err
	}
	if err = unix.Fchown(sharedFD, 0, config.HostGID); err != nil {
		_ = unix.Close(sharedFD)
		return nil, false, err
	}
	if err = clearPOSIXACLFD(sharedFD, true); err != nil {
		_ = unix.Close(sharedFD)
		return nil, false, err
	}
	if err = unix.Fchmod(sharedFD, 0o751); err != nil {
		_ = unix.Close(sharedFD)
		return nil, false, err
	}
	_ = unix.Close(sharedFD)
	if filepath.Dir(root) != sharedRoot {
		return nil, false, errors.New("shared workspace 必须是 state_root/shared-workspaces 的直接子目录")
	}
	for existingID, existing := range current.SharedWorkspaces {
		if existing == nil || existingID == workspaceID {
			continue
		}
		if pathWithin(root, existing.Root) || pathWithin(existing.Root, root) {
			return nil, false, errors.New("shared workspace 不能嵌套，避免 ACL policy 歧义")
		}
	}
	if existing := current.SharedWorkspaces[workspaceID]; existing != nil {
		if existing.Root != root {
			return nil, false, errors.New("shared workspace id 已绑定到其他路径")
		}
		if err = ensureOSGroup(existing.GroupName, existing.GID); err != nil {
			return nil, false, err
		}
		if err = ensureSharedWorkspaceRootDirectory(existing.Root, existing.GID); err != nil {
			return nil, false, err
		}
		if err = applySharedWorkspaceTreeACL(config, existing, current); err != nil {
			return nil, false, fmt.Errorf("修复 shared workspace ACL: %w", err)
		}
		return existing, false, nil
	}
	groupName := stableAccountName("nxp", workspaceID)
	gid, recovered, err := recoverStableGroupID(config, current, groupName)
	if err != nil {
		return nil, false, err
	}
	if !recovered {
		gid, err = allocateNumericID(config, current)
		if err != nil {
			return nil, false, err
		}
	}
	nextGeneration := current.Generation + 1
	created := &sharedWorkspace{
		WorkspaceID: workspaceID,
		GroupName:   groupName,
		GID:         gid,
		Root:        root,
		Members:     map[string]string{},
		Generation:  nextGeneration,
	}
	if err = ensureOSGroup(created.GroupName, created.GID); err != nil {
		return nil, false, err
	}
	if err = ensureSharedWorkspaceRootDirectory(created.Root, created.GID); err != nil {
		return nil, false, err
	}
	current.Generation = nextGeneration
	current.SharedWorkspaces[workspaceID] = created
	if err = applySharedWorkspaceTreeACL(config, created, current); err != nil {
		delete(current.SharedWorkspaces, workspaceID)
		return nil, false, fmt.Errorf("应用 shared workspace ACL: %w", err)
	}
	return created, true, nil
}

func grantSharedWorkspace(
	config launcherConfig,
	current *registry,
	workspaceID string,
	ownerUserID string,
	access string,
) (bool, error) {
	value := current.SharedWorkspaces[strings.TrimSpace(workspaceID)]
	if value == nil {
		return false, errors.New("shared workspace 不存在")
	}
	access = strings.ToLower(strings.TrimSpace(access))
	switch access {
	case workspaceAccessNone, workspaceAccessRead, workspaceAccessWrite:
	default:
		return false, errors.New("shared workspace access 只能是 read、write 或 none")
	}
	ownerUserID = strings.TrimSpace(ownerUserID)
	if ownerUserID == "" {
		return false, errors.New("owner_user_id 无效")
	}
	if access == workspaceAccessNone {
		if _, exists := value.Members[ownerUserID]; !exists {
			return false, nil
		}
	}
	if err := ensureOSGroup(value.GroupName, value.GID); err != nil {
		return false, err
	}
	if err := ensureSharedWorkspaceRootDirectory(value.Root, value.GID); err != nil {
		return false, err
	}
	identityChanged := false
	if access != workspaceAccessNone {
		_, changed, ensureErr := ensureIdentity(config, current, ownerUserID)
		if ensureErr != nil {
			return false, ensureErr
		}
		identityChanged = changed
	}
	switch access {
	case workspaceAccessNone:
		delete(value.Members, ownerUserID)
	case workspaceAccessRead, workspaceAccessWrite:
		if value.Members[ownerUserID] == access {
			return identityChanged, nil
		}
		value.Members[ownerUserID] = access
	}
	current.Generation++
	value.Generation = current.Generation
	if err := applySharedWorkspaceTreeACL(config, value, current); err != nil {
		return false, err
	}
	return true, nil
}

func ensureSharedWorkspaceRootDirectory(root string, gid int) error {
	fd, err := ensureDirectoryNoSymlink(root, 0o770)
	if err != nil {
		return err
	}
	defer unix.Close(fd)
	if err = unix.Fchown(fd, 0, gid); err != nil {
		return err
	}
	return unix.Fchmod(fd, unix.S_ISGID|0o770)
}
