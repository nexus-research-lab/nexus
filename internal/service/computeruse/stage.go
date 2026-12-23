// INPUT: geometry from the latest authorized observation and admitted actions.
// OUTPUT: the agent's pointer and annotations through the nexus-cua assist layer.
// POS: optional presentation. A missing or slow stage never blocks, allows or alters an action.
package computeruse

import (
	"context"
	"errors"
	"log/slog"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	nexuscua "github.com/nexus-research-lab/nexus-cua/sdk/go"
	"github.com/nexus-research-lab/nexus-cua/sdk/go/assist"
)

const (
	stageBinaryName = "nexuscua-stage"
	stageRetryAfter = 30 * time.Second
	// presentLimit bounds how long an action may wait for its own pointer.
	presentLimit = 700 * time.Millisecond
	maxNamed     = 2048
)

var ErrStageUnavailable = errors.New("屏幕标注组件不可用，请只用文字说明位置")

// Presenter draws for the user. It receives display geometry only.
type Presenter interface {
	Point(context.Context, assist.Pointer) error
	Draw(context.Context, assist.Mark) error
	Clear(context.Context, string) error
	ClearAll(context.Context) error
}

// stageHost starts the helper on first use and restarts it at a bounded rate.
type stageHost struct {
	mu      sync.Mutex
	path    func() string
	stage   *assist.Stage
	retryAt time.Time
	logger  *slog.Logger
}

func (h *stageHost) presenter(ctx context.Context) (Presenter, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.stage != nil {
		select {
		case <-h.stage.Done():
			h.stage = nil
			h.retryAt = time.Now().Add(stageRetryAfter)
		default:
			return h.stage, nil
		}
	}
	path := h.path()
	if path == "" || time.Now().Before(h.retryAt) {
		return nil, ErrStageUnavailable
	}
	stage, err := assist.Start(ctx, assist.Options{Path: path})
	if err != nil {
		h.retryAt = time.Now().Add(stageRetryAfter)
		if h.logger != nil {
			h.logger.Warn("屏幕标注组件启动失败", "err", err)
		}
		return nil, ErrStageUnavailable
	}
	h.stage = stage
	return stage, nil
}

func (h *stageHost) close() {
	h.mu.Lock()
	stage := h.stage
	h.stage = nil
	h.mu.Unlock()
	if stage != nil {
		_ = stage.Close()
	}
}

// stagePath accepts only the helper shipped beside the admitted runtime.
func (s *Service) stagePath() string {
	s.mu.Lock()
	binary := s.configuredBinaryPath
	s.mu.Unlock()
	if binary == "" {
		return ""
	}
	path := filepath.Join(filepath.Dir(binary), stageBinaryName)
	if !isExecutableRegularFile(path) {
		return ""
	}
	return path
}

func (r *Round) presenter(ctx context.Context) (Presenter, error) {
	if r.service == nil || r.service.present == nil {
		return nil, ErrStageUnavailable
	}
	return r.service.present(ctx)
}

type namedBox struct {
	name string
	box  nexuscua.ScreenRect
}

// scene keeps the geometry of one observation. It holds no values or pixels.
type scene struct {
	window   nexuscua.ScreenRect
	image    nexuscua.ScreenRect
	elements map[string]namedBox
}

func sceneOf(value nexuscua.WindowObservation) *scene {
	result := &scene{window: value.WindowScreenBounds, image: value.WindowScreenBounds, elements: make(map[string]namedBox)}
	if value.Screenshot != nil {
		result.image = value.Screenshot.Mapping.ScreenBounds
	}
	for _, element := range value.Elements {
		if len(result.elements) >= maxNamed {
			break
		}
		if element.ScreenBounds != nil && element.ScreenBounds.Width > 0 && element.ScreenBounds.Height > 0 {
			result.elements[string(element.ElementRef)] = namedBox{element.Name, *element.ScreenBounds}
		}
	}
	return result
}

// at maps the 0..1000 coordinates the model reads off the screenshot.
func (s *scene) at(x, y uint32) (float64, float64) {
	return s.image.X + s.image.Width*float64(x)/1000, s.image.Y + s.image.Height*float64(y)/1000
}

// presentAction flies the pointer to the target and returns as it lands, so
// the user sees where the action goes before it happens. Typed content is
// never shown: only the control's own name is.
func (r *Round) presentAction(ctx context.Context, input ActionInput) {
	r.mu.Lock()
	current := r.scene
	r.mu.Unlock()
	if current == nil {
		return
	}
	verb, press := actionCaption(input)
	if verb == "" {
		return
	}
	pointer := assist.Pointer{Press: press, Text: verb}
	switch strings.ToLower(strings.TrimSpace(input.Kind)) {
	case "click_point", "press_point", "move_pointer", "scroll", "drag":
		pointer.X, pointer.Y = current.at(input.X, input.Y)
	default:
		target, ok := current.elements[input.ElementRef]
		if !ok {
			return
		}
		pointer.X, pointer.Y = target.box.X+target.box.Width/2, target.box.Y+target.box.Height/2
		if name := shortName(target.name); name != "" {
			pointer.Text = verb + "「" + name + "」"
		}
	}
	ctx, cancel := context.WithTimeout(ctx, presentLimit)
	defer cancel()
	stage, err := r.presenter(ctx)
	if err != nil {
		return
	}
	_ = stage.Point(ctx, pointer)
}

// followDrag moves the pointer along with a native drag already in flight.
func (r *Round) followDrag(ctx context.Context, input ActionInput) {
	r.mu.Lock()
	current := r.scene
	r.mu.Unlock()
	if current == nil || !strings.EqualFold(strings.TrimSpace(input.Kind), "drag") {
		return
	}
	stage, err := r.presenter(ctx)
	if err != nil {
		return
	}
	travel := min(time.Duration(input.DurationMS)*time.Millisecond, 2*time.Second)
	x, y := current.at(input.ToX, input.ToY)
	go func() {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), travel+time.Second)
		defer cancel()
		_ = stage.Point(ctx, assist.Pointer{X: x, Y: y, Text: "拖动", Held: true, Duration: &travel})
	}()
}

func actionCaption(input ActionInput) (string, int) {
	switch strings.ToLower(strings.TrimSpace(input.Kind)) {
	case "click_point":
		return "点击", int(max(1, min(input.Count, 3)))
	case "press_point":
		return "长按", 1
	case "move_pointer":
		return "移动到这里", 0
	case "scroll":
		return "滚动", 0
	case "drag":
		return "拖动", 1
	case "focus_element":
		return "选中", 1
	case "invoke_element":
		return "点击", 1
	case "set_value":
		return "填写", 1
	case "set_range_value":
		return "调整", 1
	case "toggle_element":
		return "切换", 1
	case "select_element":
		return "选择", 1
	case "set_expanded":
		if input.Expanded {
			return "展开", 1
		}
		return "收起", 1
	}
	return "", 0
}

func shortName(name string) string {
	name = strings.Join(strings.Fields(name), " ")
	if utf8.RuneCountInString(name) > 24 {
		name = string([]rune(name)[:23]) + "…"
	}
	return name
}
