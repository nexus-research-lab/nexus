// INPUT: an approved round session, its observed window and one named control.
// OUTPUT: transient on-screen marks, withdrawn when the control changes or a new operation starts.
// POS: read-only adapter from the round lifecycle to the nexus-cua live SDK.
package computeruse

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	nexuscua "github.com/nexus-research-lab/nexus-cua/sdk/go"
	"github.com/nexus-research-lab/nexus-cua/sdk/go/assist"
	"github.com/nexus-research-lab/nexus-cua/sdk/go/live"
)

const (
	guideTTL      = 10 * time.Second
	guideInterval = 800 * time.Millisecond
	guideSamples  = 12
)

// GuideInput names one control exactly as the latest observation reported it.
type GuideInput struct {
	Role  string `json:"role"`
	Name  string `json:"name"`
	Style string `json:"style"`
	Text  string `json:"text"`
}

// AnnotateInput marks an area read off the latest screenshot, for canvases and
// apps that expose no controls.
type AnnotateInput struct {
	Marks []AreaMark `json:"marks"`
}

// AreaMark uses the same 0..1000 screenshot coordinates as pointer actions.
type AreaMark struct {
	X      uint32 `json:"x"`
	Y      uint32 `json:"y"`
	Width  uint32 `json:"width"`
	Height uint32 `json:"height"`
	Style  string `json:"style"`
	Text   string `json:"text"`
}

const maxAreaMarks = 6

// activeGuide belongs to one point_to call.
type activeGuide struct {
	id     string
	cancel context.CancelFunc
	done   chan struct{}
	stage  Presenter
}

func markShape(style string) (assist.Shape, error) {
	switch shape := assist.Shape(strings.ToLower(strings.TrimSpace(style))); shape {
	case "":
		return assist.Box, nil
	case assist.Ring, assist.Box, assist.Arrow, assist.Spotlight:
		return shape, nil
	default:
		return "", fmt.Errorf("Computer Use 标注样式无效: %q", style)
	}
}

// PointTo locates one control and keeps checking it for a bounded time. The
// live session borrows the round's grant, so it is never stopped here:
// Round.Close remains the only owner of revocation.
func (r *Round) PointTo(ctx context.Context, id string, input GuideInput) (map[string]any, error) {
	target := live.Target{Role: strings.TrimSpace(input.Role), Name: input.Name}
	if id == "" || target.Role == "" || strings.TrimSpace(target.Name) == "" {
		return nil, errors.New("Computer Use point_to 需要控件的 role 和 name")
	}
	shape, err := markShape(input.Style)
	if err != nil {
		return nil, err
	}
	stage, err := r.presenter(ctx)
	if err != nil {
		return nil, err
	}
	r.mutationMu.Lock()
	defer r.mutationMu.Unlock()
	r.endGuide(true)
	r.mu.Lock()
	if err := r.ensureOpenLocked(); err != nil {
		r.mu.Unlock()
		return nil, err
	}
	if r.sessionID == "" || r.application == nil {
		r.mu.Unlock()
		return nil, ErrNoTarget
	}
	if len(r.pending) > 0 || len(r.pendingLaunches) > 0 {
		r.mu.Unlock()
		return nil, ErrMutationPending
	}
	if r.window == nil {
		r.mu.Unlock()
		return nil, ErrNoObservation
	}
	client, ok := r.client.(live.Client)
	if !ok {
		r.mu.Unlock()
		return nil, errors.New("Computer Use runtime 不支持实时指示")
	}
	binding := live.Binding{SessionID: r.sessionID, WindowRef: r.window.WindowRef}
	// Any new observation retires the references the model holds.
	r.observationID = ""
	r.mu.Unlock()

	session, err := live.Bind(client, binding)
	if err != nil {
		return nil, err
	}
	// The watch outlives this command but not the round.
	watchCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), guideTTL)
	detach := context.AfterFunc(ctx, cancel)
	started := false
	defer func() {
		if !started {
			detach()
			cancel()
		}
	}()
	turn, err := session.Begin(watchCtx)
	if err != nil {
		return nil, err
	}
	marker, err := turn.Guide(target)
	if err != nil {
		r.handleSessionError(err)
		return nil, guideError(err)
	}
	if !detach() {
		return nil, ctx.Err()
	}
	guide := &activeGuide{id: id, cancel: cancel, done: make(chan struct{}), stage: stage}
	r.mu.Lock()
	if r.closed || r.sessionID != binding.SessionID {
		r.mu.Unlock()
		return nil, ErrRoundClosed
	}
	r.guide = guide
	r.mu.Unlock()
	if err := stage.Draw(watchCtx, assist.Mark{
		Key: id, Shape: shape, Rect: marker.Control, Window: &marker.Window, Text: input.Text, TTL: guideTTL,
	}); err != nil {
		r.mu.Lock()
		r.guide = nil
		r.mu.Unlock()
		return nil, drawError(err)
	}
	// The pointer is decoration: the mark already shows the place.
	_ = stage.Point(watchCtx, assist.Pointer{
		X: marker.Control.X + marker.Control.Width/2, Y: marker.Control.Y + marker.Control.Height/2, TTL: guideTTL,
	})
	started = true
	go guide.watch(turn, target, marker)
	return map[string]any{
		"located": true, "marker_id": id, "expires_in_ms": guideTTL.Milliseconds(),
		"displayed": true, "fresh_observation_required": true,
	}, nil
}

// watch withdraws the marker once the control moves, disappears or changes
// state. Caller cancellation is silent: endGuide decides what stays visible.
func (g *activeGuide) watch(turn *live.Turn, target live.Target, shown live.Marker) {
	defer close(g.done)
	defer g.cancel()
	if guideHolds(turn, target, shown) || turn.Context().Err() != nil {
		return
	}
	g.clear()
}

// guideHolds returns true when the bounded watch ends without a change.
func guideHolds(turn *live.Turn, target live.Target, shown live.Marker) bool {
	tracker, err := turn.Track(target)
	if err != nil {
		return false
	}
	watch, err := turn.Watch(guideTTL, guideInterval, guideSamples)
	if err != nil {
		return false
	}
	var baseline *live.ControlState
	for {
		more, err := watch.Wait()
		if err != nil {
			return false
		}
		if !more {
			return true
		}
		delta, err := tracker.Next()
		if err != nil {
			return false
		}
		if delta == nil {
			continue
		}
		if delta.Window != shown.Window || len(delta.Controls) != 1 {
			return false
		}
		state := delta.Controls[0]
		// Moving keyboard focus does not make the location wrong.
		state.Focused = false
		if state.Bounds != shown.Control || (baseline != nil && *baseline != state) {
			return false
		}
		baseline = &state
	}
}

// endGuide stops the watch before another round operation observes the same
// window. Reads may leave the marker until its TTL, changes must clear it.
func (r *Round) endGuide(clear bool) {
	r.mu.Lock()
	guide, annotated := r.guide, r.annotated
	r.guide = nil
	if clear {
		r.annotated = nil
	}
	r.mu.Unlock()
	if clear && annotated != nil {
		clearStage(annotated)
	}
	if guide == nil {
		return
	}
	guide.cancel()
	<-guide.done
	if clear {
		guide.clear()
	}
}

func (g *activeGuide) clear() { clearStage(g.stage) }

// clearStage also removes the pointer, which would otherwise point at nothing.
func clearStage(stage Presenter) {
	ctx, cancel := context.WithTimeout(context.Background(), presentLimit)
	defer cancel()
	_ = stage.ClearAll(ctx)
}

// Annotate draws areas from the latest screenshot. It reads nothing new, so the
// observation the model holds stays valid.
func (r *Round) Annotate(ctx context.Context, id string, input AnnotateInput) (map[string]any, error) {
	if id == "" || len(input.Marks) == 0 || len(input.Marks) > maxAreaMarks {
		return nil, fmt.Errorf("Computer Use annotate 需要 1 到 %d 个标注", maxAreaMarks)
	}
	marks := make([]assist.Mark, 0, len(input.Marks))
	r.mutationMu.Lock()
	defer r.mutationMu.Unlock()
	r.mu.Lock()
	if err := r.ensureOpenLocked(); err != nil {
		r.mu.Unlock()
		return nil, err
	}
	current, observed := r.scene, r.observationID != ""
	r.mu.Unlock()
	if current == nil || !observed {
		return nil, ErrNoObservation
	}
	for index, area := range input.Marks {
		shape, err := markShape(area.Style)
		if err != nil {
			return nil, err
		}
		if area.Width == 0 || area.Height == 0 || area.X > 1000 || area.Y > 1000 || area.Width > 1000-area.X || area.Height > 1000-area.Y {
			return nil, errors.New("Computer Use 标注区域必须在截图的 0..1000 范围内")
		}
		x, y := current.at(area.X, area.Y)
		rect := nexuscua.ScreenRect{X: x, Y: y, Width: current.image.Width * float64(area.Width) / 1000,
			Height: current.image.Height * float64(area.Height) / 1000}
		mark := assist.Mark{Key: fmt.Sprintf("%s:%d", id, index), Shape: shape, Rect: rect, Text: area.Text, TTL: guideTTL}
		// Menus in an application scene may extend past the window they belong to.
		if window := current.window; rect.X >= window.X && rect.Y >= window.Y &&
			rect.X+rect.Width <= window.X+window.Width && rect.Y+rect.Height <= window.Y+window.Height {
			mark.Window = &window
		}
		marks = append(marks, mark)
	}
	stage, err := r.presenter(ctx)
	if err != nil {
		return nil, err
	}
	r.endGuide(true)
	for index, mark := range marks {
		if err := stage.Draw(ctx, mark); err != nil {
			for _, drawn := range marks[:index] {
				_ = stage.Clear(ctx, drawn.Key)
			}
			return nil, drawError(err)
		}
	}
	r.mu.Lock()
	r.annotated = stage
	r.mu.Unlock()
	return map[string]any{"displayed": true, "count": len(marks), "expires_in_ms": guideTTL.Milliseconds()}, nil
}

func drawError(err error) error {
	if errors.Is(err, assist.ErrHidden) {
		return errors.New("目标窗口被遮挡、移动或不在屏幕上，没有画出标注。请重新 observe，或只用文字说明")
	}
	return fmt.Errorf("%w: %w", ErrStageUnavailable, err)
}

func guideError(err error) error {
	hint := ""
	switch {
	case errors.Is(err, live.ErrPartial):
		hint = "窗口控件树不完整，无法确认目标唯一"
	case errors.Is(err, live.ErrMissing):
		hint = "没有找到该控件，请重新 observe 并使用返回的 role 和 name"
	case errors.Is(err, live.ErrAmbiguous):
		hint = "有多个相同 role 和 name 的控件，无法唯一指示"
	case errors.Is(err, live.ErrBounds):
		hint = "控件不在所选窗口的可见范围内，弹出菜单和独立浮层暂不支持指示"
	default:
		return err
	}
	return fmt.Errorf("%s: %w", hint, err)
}

var _ live.Client = (*nexuscua.Client)(nil)
