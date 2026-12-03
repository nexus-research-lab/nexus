// INPUT: 已认证的项目文件请求：工作目录相对目录 / 路径，记忆文档路径、正文与读取基线 revision。
// OUTPUT: 工作目录单目录列举与文件正文、项目记忆快照 / 正文 / 条件写入结果 / 删除结果；错误经 projectFailures 映射。
// POS: 项目文件面的 HTTP 适配层；工作目录只读，记忆可读写，规则都在 service/project 与 service/workspace。
package project

import (
	"net/http"

	"github.com/go-chi/chi/v5"
)

// HandleListWorkDir 列举工作目录里的一个目录（query dir，空为根）。
func (h *Handlers) HandleListWorkDir(writer http.ResponseWriter, request *http.Request) {
	listing, err := h.projects.ListWorkDir(request.Context(), chi.URLParam(request, "project_id"), request.URL.Query().Get("dir"))
	h.write(writer, request, listing, err)
}

// HandleWorkDirFile 读取工作目录里的一个文件（query path）。
func (h *Handlers) HandleWorkDirFile(writer http.ResponseWriter, request *http.Request) {
	content, err := h.projects.ReadWorkDirFile(request.Context(), chi.URLParam(request, "project_id"), request.URL.Query().Get("path"))
	h.write(writer, request, content, err)
}

// HandleMemory 返回项目记忆目录的记忆布局。
func (h *Handlers) HandleMemory(writer http.ResponseWriter, request *http.Request) {
	snapshot, err := h.projects.MemorySnapshot(request.Context(), chi.URLParam(request, "project_id"))
	h.write(writer, request, snapshot, err)
}

// HandleMemoryFile 读取一份项目记忆文档（query path）。
func (h *Handlers) HandleMemoryFile(writer http.ResponseWriter, request *http.Request) {
	content, err := h.projects.ReadMemoryFile(request.Context(), chi.URLParam(request, "project_id"), request.URL.Query().Get("path"))
	h.write(writer, request, content, err)
}

// HandleUpdateMemoryFile 条件写入一份项目记忆文档。
func (h *Handlers) HandleUpdateMemoryFile(writer http.ResponseWriter, request *http.Request) {
	var payload struct {
		Path             string  `json:"path"`
		Content          string  `json:"content"`
		ExpectedRevision *string `json:"expected_revision"`
	}
	if !h.api.BindJSON(writer, request, &payload) {
		return
	}
	content, err := h.projects.WriteMemoryFile(
		request.Context(),
		chi.URLParam(request, "project_id"),
		payload.Path,
		payload.Content,
		trimmedPointer(payload.ExpectedRevision),
	)
	h.write(writer, request, content, err)
}

// HandleDeleteMemory 删除 memory/ 下的一份正文记忆（query path）。
func (h *Handlers) HandleDeleteMemory(writer http.ResponseWriter, request *http.Request) {
	path := request.URL.Query().Get("path")
	err := h.projects.DeleteMemoryDocument(request.Context(), chi.URLParam(request, "project_id"), path)
	h.write(writer, request, map[string]string{"path": path}, err)
}

func (h *Handlers) write(writer http.ResponseWriter, request *http.Request, value any, err error) {
	if err != nil {
		h.writeError(writer, request, err)
		return
	}
	h.api.WriteSuccess(writer, value)
}
