// INPUT: 上传的附加文件（文件名、可选标签、内容流）与删除请求。
// OUTPUT: 项目状态目录 context/ 下的文件副本与 project_context_items 行；列表只给名称与大小，内容由协调者按需读。
// POS: Project 附加上下文的唯一写入口；先写文件再落库，落库失败即删文件，删除时先删行再删文件。
package project

import (
	"context"
	"errors"
	"io"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	projectstore "github.com/nexus-research-lab/nexus/internal/storage/project"
)

// ContextItemMaxBytes 是单个附加文件的上限。
const ContextItemMaxBytes = 20 << 20

// ErrContextItemTooLarge 表示上传文件超过 ContextItemMaxBytes。
var ErrContextItemTooLarge = errors.New("project context item exceeds size limit")

// ListContextItems 列出项目的附加文件。
func (s *Service) ListContextItems(ctx context.Context, projectID string) ([]protocol.ProjectContextItemView, error) {
	ownerUserID := authctx.OwnerUserID(ctx)
	if _, err := s.repo.Get(ctx, ownerUserID, projectID); err != nil {
		return nil, err
	}
	items, err := s.repo.ListContextItems(ctx, ownerUserID, projectID)
	if err != nil {
		return nil, err
	}
	result := make([]protocol.ProjectContextItemView, 0, len(items))
	for _, item := range items {
		result = append(result, contextItemView(item))
	}
	return result, nil
}

// AddContextItem 把上传文件存进 context/<item_id><ext> 并登记；label 为空时取文件名。
func (s *Service) AddContextItem(
	ctx context.Context,
	projectID string,
	fileName string,
	label string,
	content io.Reader,
) (protocol.ProjectContextItemView, error) {
	ownerUserID := authctx.OwnerUserID(ctx)
	if _, err := s.repo.Get(ctx, ownerUserID, projectID); err != nil {
		return protocol.ProjectContextItemView{}, err
	}
	if label == "" {
		label = filepath.Base(fileName)
	}
	if label == "" || label == "." || utf8.RuneCountInString(label) > 255 || strings.ContainsAny(label, "\r\n") {
		return protocol.ProjectContextItemView{}, ErrInvalidInput
	}
	now := s.now()
	item := projectstore.ContextItem{
		ItemID:    protocol.NewProjectContextItemID(),
		ProjectID: projectID,
		Label:     label,
		CreatedAt: now,
		UpdatedAt: now,
	}
	item.BlobRef = item.ItemID + safeExtension(fileName)

	dir, err := openContextDir(ownerUserID, projectID)
	if err != nil {
		return protocol.ProjectContextItemView{}, err
	}
	defer dir.Close()
	counter := &countingReader{reader: io.LimitReader(content, ContextItemMaxBytes+1)}
	if err = dir.WriteFileAtomicFrom(item.BlobRef, counter, 0o600); err != nil {
		return protocol.ProjectContextItemView{}, err
	}
	if counter.size > ContextItemMaxBytes {
		_ = dir.Remove(item.BlobRef)
		return protocol.ProjectContextItemView{}, ErrContextItemTooLarge
	}
	item.Size = counter.size
	if err = s.repo.AddContextItem(ctx, ownerUserID, item); err != nil {
		_ = dir.Remove(item.BlobRef)
		return protocol.ProjectContextItemView{}, err
	}
	return contextItemView(item), nil
}

// DeleteContextItem 删除一个附加文件的登记与副本。
func (s *Service) DeleteContextItem(ctx context.Context, projectID string, itemID string) error {
	ownerUserID := authctx.OwnerUserID(ctx)
	item, err := s.repo.DeleteContextItem(ctx, ownerUserID, projectID, itemID)
	if err != nil {
		return err
	}
	dir, err := openContextDir(ownerUserID, projectID)
	if err == nil {
		defer dir.Close()
		err = dir.Remove(item.BlobRef)
	}
	if err != nil {
		logx.FromContext(ctx).Warn("删除 Project 附加文件副本失败", "project_id", projectID, "item_id", itemID, "err", err)
	}
	return nil
}

// safeExtension 只保留短的字母数字扩展名，方便协调者按类型读取；其余一律丢弃。
func safeExtension(fileName string) string {
	extension := strings.ToLower(filepath.Ext(fileName))
	if len(extension) < 2 || len(extension) > 16 {
		return ""
	}
	for _, char := range extension[1:] {
		if (char < 'a' || char > 'z') && (char < '0' || char > '9') {
			return ""
		}
	}
	return extension
}

type countingReader struct {
	reader io.Reader
	size   int64
}

func (r *countingReader) Read(buffer []byte) (int, error) {
	count, err := r.reader.Read(buffer)
	r.size += int64(count)
	return count, err
}

func contextItemView(item projectstore.ContextItem) protocol.ProjectContextItemView {
	return protocol.ProjectContextItemView{
		ItemID:    item.ItemID,
		Label:     item.Label,
		Size:      item.Size,
		CreatedAt: item.CreatedAt,
	}
}
