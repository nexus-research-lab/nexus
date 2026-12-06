// INPUT: 已在受限根内无符号链接打开的普通文件、文件名与请求的 disposition（attachment / inline）。
// OUTPUT: 带 Content-Disposition 的 Range 文件响应；内联预览超限时写出 workspace.inline_preview_too_large。
// POS: Agent workspace 与项目工作目录共用的文件下载 / 内联预览写出入口；路径校验与打开留在 service 层。
package shared

import (
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

const (
	fileDispositionAttachment = "attachment"
	fileDispositionInline     = "inline"
	// InlinePreviewMaxBytes 是非 PDF 文件内联预览的大小上限；PDF 由浏览器按 Range 分段读取，不受此限。
	InlinePreviewMaxBytes = 15 * 1024 * 1024
)

// ServeFileTransfer 按 query disposition 下载或内联预览已打开的文件；只有 Stat 失败时返回错误，由调用方按自身失败表写出。
func (a *API) ServeFileTransfer(writer http.ResponseWriter, request *http.Request, file *os.File, fileName string) error {
	info, err := file.Stat()
	if err != nil {
		return err
	}
	disposition := fileDispositionAttachment
	if request.URL.Query().Get("disposition") == fileDispositionInline {
		disposition = fileDispositionInline
	}
	if disposition == fileDispositionInline &&
		!strings.EqualFold(filepath.Ext(fileName), ".pdf") &&
		info.Size() > InlinePreviewMaxBytes {
		a.WriteError(writer, request, http.StatusRequestEntityTooLarge, FailureSpec{
			Code: "workspace.inline_preview_too_large", Category: protocol.FailureCategoryValidation,
			Effect: protocol.FailureEffectNotApplicable, Detail: "文件过大，无法内置预览，请下载后查看",
		})
		return nil
	}
	// 预览与下载共用同一路由，但内容处置必须显式分流，避免 PDF/图片预览复用下载语义。
	writer.Header().Set("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": fileName}))
	http.ServeContent(writer, request, fileName, info.ModTime(), file)
	return nil
}
