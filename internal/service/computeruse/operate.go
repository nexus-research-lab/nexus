// INPUT: an admitted round, host consent callbacks and the nexus-cua step operator.
// OUTPUT: one operator per round that shares the round's lifetime, confined screenshots and on-screen feedback.
// POS: the desktop assistant's direct path. Consent stays with the caller; batching and yielding stay in nexus-cua.
package computeruse

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	nexuscua "github.com/nexus-research-lab/nexus-cua/sdk/go"
	"github.com/nexus-research-lab/nexus-cua/sdk/go/assist"
	"github.com/nexus-research-lab/nexus-cua/sdk/go/assist/operate"
)

// OperatorConsent is what only the host can decide.
type OperatorConsent struct {
	Authorize  func(context.Context, operate.App) error
	Resume     func(context.Context, operate.App) error
	Confirm    func(context.Context, operate.App, operate.Step, string) error
	Redirected func() bool
}

// Operator returns the round's step operator. The first caller fixes consent
// for the round, so a later call cannot widen it.
func (s *Service) Operator(ctx context.Context, owner, roundID string, consent OperatorConsent) (*operate.Operator, error) {
	round, err := s.Round(ctx, owner, roundID)
	if err != nil {
		return nil, err
	}
	round.mu.Lock()
	defer round.mu.Unlock()
	if err := round.ensureOpenLocked(); err != nil {
		return nil, err
	}
	if round.operator != nil {
		return round.operator, nil
	}
	client, ok := round.client.(operate.Client)
	if !ok {
		return nil, errors.New("Computer Use runtime 不支持连续操作")
	}
	operator, err := operate.New(client, operate.Options{
		Authorize: consent.Authorize, Resume: consent.Resume, Confirm: consent.Confirm, Redirected: consent.Redirected,
		Skip: skipHost(), Present: round.presentStep, Mark: round.markArea,
		ReadImage: func(artifact nexuscua.ScreenshotArtifact) ([]byte, error) {
			encoded, _, err := round.readArtifact(artifact.Path)
			if err != nil {
				return nil, err
			}
			return base64.StdEncoding.DecodeString(encoded)
		},
	})
	if err != nil {
		return nil, err
	}
	round.operator = operator
	return operator, nil
}

// skipHost keeps the assistant from looking at or operating Nexus itself.
func skipHost() func(operate.App) bool {
	executable, err := os.Executable()
	if err != nil {
		return nil
	}
	bundle := bundleRoot(executable)
	if bundle == "" {
		return nil
	}
	return func(app operate.App) bool {
		path := app.Provenance.ExecutablePath
		return path != nil && strings.HasPrefix(filepath.Clean(*path), bundle+string(filepath.Separator))
	}
}

func bundleRoot(executable string) string {
	root, _, found := strings.Cut(filepath.Clean(executable), ".app"+string(filepath.Separator))
	if !found {
		return ""
	}
	return root + ".app"
}

// presentStep shows where the next step lands. Feedback never blocks work
// longer than presentLimit and never fails it.
func (r *Round) presentStep(ctx context.Context, event operate.Event) {
	ctx, cancel := context.WithTimeout(ctx, presentLimit)
	defer cancel()
	stage, err := r.presenter(ctx)
	if err != nil {
		return
	}
	r.mu.Lock()
	marked := r.annotated
	if !event.Waiting {
		r.annotated = nil
	}
	if event.Located {
		r.pointer = [2]float64{event.X, event.Y}
	}
	at := r.pointer
	r.mu.Unlock()
	if marked != nil && !event.Waiting {
		_ = stage.ClearAll(ctx)
	}
	text, press := stepCaption(event)
	if text == "" || (!event.Located && at == [2]float64{}) {
		return
	}
	_ = stage.Point(ctx, assist.Pointer{X: at[0], Y: at[1], Text: text, Press: press})
}

func stepCaption(event operate.Event) (string, int) {
	if event.Waiting {
		return "你先用，停下后我继续", 0
	}
	verb, press := map[string]string{
		"click": "点击", "double_click": "双击", "right_click": "右键", "hover": "移动到这里",
		"drag": "拖动", "scroll": "滚动", "type": "输入", "key": "按键",
	}[event.Do], 0
	switch event.Do {
	case "click", "right_click", "drag":
		press = 1
	case "double_click":
		press = 2
	}
	if verb != "" && event.Control != "" {
		verb += "「" + shortName(event.Control) + "」"
	}
	return verb, press
}

func (r *Round) markArea(ctx context.Context, area nexuscua.ScreenRect, text string) error {
	stage, err := r.presenter(ctx)
	if err != nil {
		return err
	}
	r.mu.Lock()
	r.marks++
	key := fmt.Sprintf("point:%d", r.marks)
	r.mu.Unlock()
	if err := stage.Draw(ctx, assist.Mark{Key: key, Shape: assist.Box, Rect: area, Text: text, TTL: guideTTL}); err != nil {
		return drawError(err)
	}
	r.mu.Lock()
	r.annotated = stage
	r.mu.Unlock()
	return nil
}

// closeOperator revokes a running batch before anything waits on it.
func (r *Round) closeOperator() error {
	r.mu.Lock()
	operator := r.operator
	r.operator = nil
	r.mu.Unlock()
	if operator == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	return operator.Close(ctx)
}
