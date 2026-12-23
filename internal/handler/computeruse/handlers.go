package computeruse

import (
	"net/http"

	handlershared "github.com/nexus-research-lab/nexus/internal/handler/shared"
	computerusesvc "github.com/nexus-research-lab/nexus/internal/service/computeruse"
)

type Handlers struct {
	api     *handlershared.API
	service *computerusesvc.Service
}

func New(api *handlershared.API, service *computerusesvc.Service) *Handlers {
	return &Handlers{api: api, service: service}
}

type statusResponse struct {
	computerusesvc.CUAInstallationStatus
	// ProtectionOverride 表示本机由一项系统权限同时管理控件与键鼠（macOS 27.3+）。
	ProtectionOverride bool                `json:"protection_override,omitempty"`
	Permissions        *permissionResponse `json:"permissions,omitempty"`
}

func newStatusResponse(status computerusesvc.CUAInstallationStatus) statusResponse {
	return statusResponse{CUAInstallationStatus: status, ProtectionOverride: computerusesvc.UsesProtectionOverride()}
}

type permissionResponse struct {
	ScreenCapture string `json:"screen_capture"`
	Accessibility string `json:"accessibility"`
	InputControl  string `json:"input_control"`
}

func (h *Handlers) requireService(writer http.ResponseWriter) bool {
	writer.Header().Set("Cache-Control", "no-store")
	if h.service == nil {
		h.api.WriteFailure(writer, http.StatusNotFound, "Computer Use 当前不可用")
		return false
	}
	return true
}

func (h *Handlers) HandleStatus(writer http.ResponseWriter, _ *http.Request) {
	if !h.requireService(writer) {
		return
	}
	h.api.WriteSuccess(writer, newStatusResponse(h.service.InstallationStatus()))
}

func (h *Handlers) HandleInstall(writer http.ResponseWriter, request *http.Request) {
	if !h.requireService(writer) {
		return
	}
	status, err := h.service.Install(request.Context())
	if err != nil {
		h.writeServiceError(writer, err)
		return
	}
	h.api.WriteSuccess(writer, newStatusResponse(status))
}

func (h *Handlers) HandleEnable(writer http.ResponseWriter, request *http.Request) {
	h.handleSetEnabled(writer, request, true)
}

func (h *Handlers) HandleDisable(writer http.ResponseWriter, request *http.Request) {
	h.handleSetEnabled(writer, request, false)
}

func (h *Handlers) handleSetEnabled(writer http.ResponseWriter, request *http.Request, enabled bool) {
	if !h.requireService(writer) {
		return
	}
	if err := h.service.SetEnabled(request.Context(), enabled); err != nil {
		h.writeServiceError(writer, err)
		return
	}
	h.api.WriteSuccess(writer, newStatusResponse(h.service.InstallationStatus()))
}

func (h *Handlers) HandleCheckPermissions(writer http.ResponseWriter, request *http.Request) {
	if !h.requireService(writer) {
		return
	}
	permissions, err := h.service.CheckPermissions(request.Context())
	if err != nil {
		h.writeServiceError(writer, err)
		return
	}
	response := newStatusResponse(h.service.InstallationStatus())
	response.Permissions = &permissionResponse{
		ScreenCapture: string(permissions.ScreenCapture),
		Accessibility: string(permissions.Accessibility),
		InputControl:  string(permissions.InputControl),
	}
	h.api.WriteSuccess(writer, response)
}

var computerUseErrorRules = []handlershared.ErrorRule{
	{Target: computerusesvc.ErrCUANoRelease, Status: http.StatusNotFound, Detail: "GitHub 暂无可用的 CUA 安装包"},
	{Target: computerusesvc.ErrCUANotInstalled, Status: http.StatusConflict, Detail: "请先安装 CUA"},
	{Target: computerusesvc.ErrDisabled, Status: http.StatusConflict, Detail: "请先开启 CUA"},
	{Target: computerusesvc.ErrCUAReleaseRejected, Status: http.StatusBadGateway, Detail: "GitHub 的 CUA 安装包未通过校验"},
	{Target: computerusesvc.ErrCUAChecksumMismatch, Status: http.StatusBadGateway, Detail: "GitHub 的 CUA 安装包未通过校验"},
}

func (h *Handlers) writeServiceError(writer http.ResponseWriter, err error) {
	h.api.WriteMappedFailure(writer, err, http.StatusInternalServerError, "Computer Use 操作失败，请稍后重试", computerUseErrorRules...)
}
