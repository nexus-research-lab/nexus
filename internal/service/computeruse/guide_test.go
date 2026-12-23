// INPUT: a fake runtime whose control moves, disappears or stays still.
// OUTPUT: assertions on marker publication, withdrawal and round ownership.
// POS: regression tests for read-only guidance without native privileges.
package computeruse

import (
	"context"
	"errors"
	"reflect"
	"sync"
	"testing"
	"time"

	nexuscua "github.com/nexus-research-lab/nexus-cua/sdk/go"
	"github.com/nexus-research-lab/nexus-cua/sdk/go/assist"
	"github.com/nexus-research-lab/nexus-cua/sdk/go/live"
)

// guideClient serializes observations because the watch reads in the background.
type guideClient struct {
	*fakeClient
	mu       sync.Mutex
	reads    int
	elements func(read int) []nexuscua.AccessibilityElement
}

func (c *guideClient) ObserveWindow(_ context.Context, input nexuscua.ObserveWindowInput, _ time.Duration) (nexuscua.WindowObservation, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.reads++
	return nexuscua.WindowObservation{
		ObservationID: "observation-guide", WindowRef: input.WindowRef, ElementsComplete: true,
		WindowScreenBounds: nexuscua.ScreenRect{X: 100, Y: 50, Width: 800, Height: 600},
		Elements:           c.elements(c.reads),
	}, nil
}

func (*guideClient) ReconcileMutation(context.Context, nexuscua.RequestID, time.Duration, time.Duration) (nexuscua.MutationReconciliation, error) {
	return nexuscua.MutationReconciliation{}, errors.New("guidance must not mutate")
}

func exportButton(x float64) nexuscua.AccessibilityElement {
	return nexuscua.AccessibilityElement{ElementRef: "element-1", Role: "AXButton", Name: "Export", Enabled: true,
		ScreenBounds: &nexuscua.ScreenRect{X: x, Y: 80, Width: 70, Height: 30}}
}

func still(int) []nexuscua.AccessibilityElement {
	return []nexuscua.AccessibilityElement{exportButton(200)}
}

// shownMark is one visible change on the fake stage. A nil mark means cleared.
type shownMark struct{ mark *assist.Mark }

type fakeStage struct {
	marks   chan shownMark
	points  []assist.Pointer
	onPoint func()
	drawErr error
}

func (s *fakeStage) Point(_ context.Context, pointer assist.Pointer) error {
	s.points = append(s.points, pointer)
	if s.onPoint != nil {
		s.onPoint()
	}
	return nil
}

func (s *fakeStage) Draw(_ context.Context, mark assist.Mark) error {
	if s.drawErr != nil {
		return s.drawErr
	}
	s.marks <- shownMark{&mark}
	return nil
}

func (s *fakeStage) Clear(context.Context, string) error { s.marks <- shownMark{}; return nil }
func (s *fakeStage) ClearAll(context.Context) error      { s.marks <- shownMark{}; return nil }

func prepareGuide(t *testing.T, elements func(int) []nexuscua.AccessibilityElement) (*Round, *guideClient, *fakeStage) {
	t.Helper()
	service, fake, _ := newFakeService(t)
	stage := &fakeStage{marks: make(chan shownMark, 16)}
	service.present = func(context.Context) (Presenter, error) { return stage, nil }
	round := prepareRound(t, service)
	client := &guideClient{fakeClient: fake, elements: elements}
	round.client = client
	t.Cleanup(func() { _ = round.Close(context.Background()) })
	return round, client, stage
}

func pointAt(round *Round) (map[string]any, error) {
	return round.PointTo(context.Background(), "guide-1", GuideInput{Role: "AXButton", Name: "Export", Text: "在这里"})
}

func nextMarker(t *testing.T, stage *fakeStage) shownMark {
	t.Helper()
	select {
	case marker := <-stage.marks:
		return marker
	case <-time.After(3 * time.Second):
		t.Fatal("no marker update")
		return shownMark{}
	}
}

func expectQuiet(t *testing.T, stage *fakeStage) {
	t.Helper()
	select {
	case marker := <-stage.marks:
		t.Fatalf("unexpected marker update: %#v", marker)
	case <-time.After(2 * guideInterval):
	}
}

func TestPointToPublishesGeometryAndRetiresTheObservation(t *testing.T) {
	round, client, stage := prepareGuide(t, still)
	result, err := pointAt(round)
	if err != nil {
		t.Fatal(err)
	}
	shown := nextMarker(t, stage)
	if mark := shown.mark; mark == nil || mark.Key != "guide-1" || mark.TTL != guideTTL || mark.Shape != assist.Box || mark.Text != "在这里" ||
		mark.Rect != (nexuscua.ScreenRect{X: 200, Y: 80, Width: 70, Height: 30}) ||
		mark.Window == nil || *mark.Window != (nexuscua.ScreenRect{X: 100, Y: 50, Width: 800, Height: 600}) {
		t.Fatalf("mark = %#v", mark)
	}
	if len(stage.points) != 1 || stage.points[0].X != 235 || stage.points[0].Y != 95 || stage.points[0].Press != 0 {
		t.Fatalf("pointer = %#v", stage.points)
	}
	if result["marker_id"] != "guide-1" || result["fresh_observation_required"] != true {
		t.Fatalf("result = %#v", result)
	}
	_, err = round.PerformAction(context.Background(), "action-1", ActionInput{Kind: "type_text", ElementRef: "element-1", Text: "x"})
	if !errors.Is(err, ErrNoObservation) || client.performCalls != 0 {
		t.Fatalf("retired observation still authorized an action: err=%v calls=%d", err, client.performCalls)
	}
}

func TestPointToWithdrawsWhenTheControlChanges(t *testing.T) {
	for name, later := range map[string][]nexuscua.AccessibilityElement{
		"moved": {exportButton(260)}, "missing": nil, "ambiguous": {exportButton(200), exportButton(300)},
	} {
		t.Run(name, func(t *testing.T) {
			round, _, stage := prepareGuide(t, func(read int) []nexuscua.AccessibilityElement {
				if read == 1 {
					return still(read)
				}
				return later
			})
			if _, err := pointAt(round); err != nil {
				t.Fatal(err)
			}
			nextMarker(t, stage)
			if gone := nextMarker(t, stage); gone.mark != nil {
				t.Fatalf("withdrawal = %#v", gone)
			}
		})
	}
}

func TestPointToKeepsAnUnchangedMarkerThroughReadsAndRoundEnd(t *testing.T) {
	for name, next := range map[string]func(*Round) error{
		"watch":   func(*Round) error { return nil },
		"observe": func(r *Round) error { _, err := r.Observe(context.Background(), ObserveInput{}); return err },
		"close":   func(r *Round) error { return r.Close(context.Background()) },
	} {
		t.Run(name, func(t *testing.T) {
			round, client, stage := prepareGuide(t, still)
			if _, err := pointAt(round); err != nil {
				t.Fatal(err)
			}
			nextMarker(t, stage)
			if err := next(round); err != nil {
				t.Fatal(err)
			}
			client.mu.Lock()
			before := client.reads
			client.mu.Unlock()
			expectQuiet(t, stage)
			client.mu.Lock()
			after := client.reads
			client.mu.Unlock()
			if watching := after > before; watching != (name == "watch") {
				t.Fatalf("background reads before=%d after=%d", before, after)
			}
		})
	}
}

func TestPointToIsClearedByLaterChanges(t *testing.T) {
	round, _, stage := prepareGuide(t, still)
	if _, err := pointAt(round); err != nil {
		t.Fatal(err)
	}
	nextMarker(t, stage)
	if _, err := round.SelectTarget(context.Background(), "Fixture", TargetOptions{}, func(TargetGrant) error { return nil }); err != nil {
		t.Fatal(err)
	}
	if gone := nextMarker(t, stage); gone.mark != nil {
		t.Fatalf("withdrawal = %#v", gone)
	}
}

func TestPointToRefusesUncertainTargetsAndMissingDisplays(t *testing.T) {
	for name, tc := range map[string]struct {
		elements []nexuscua.AccessibilityElement
		want     error
	}{
		"missing":   {nil, live.ErrMissing},
		"ambiguous": {[]nexuscua.AccessibilityElement{exportButton(200), exportButton(300)}, live.ErrAmbiguous},
		"outside":   {[]nexuscua.AccessibilityElement{exportButton(5000)}, live.ErrBounds},
	} {
		t.Run(name, func(t *testing.T) {
			round, _, stage := prepareGuide(t, func(int) []nexuscua.AccessibilityElement { return tc.elements })
			if _, err := pointAt(round); !errors.Is(err, tc.want) {
				t.Fatalf("error = %v, want %v", err, tc.want)
			}
			if len(stage.marks) != 0 {
				t.Fatal("an unverified location was published")
			}
		})
	}
	round, client, stage := prepareGuide(t, still)
	stage.drawErr = assist.ErrHidden
	if _, err := pointAt(round); err == nil || round.guide != nil || len(stage.points) != 0 {
		t.Fatalf("covered target: err=%v guide=%v points=%v", err, round.guide, stage.points)
	}
	round.service.present = nil
	if _, err := pointAt(round); !errors.Is(err, ErrStageUnavailable) {
		t.Fatalf("missing stage = %v", err)
	}
	time.Sleep(guideInterval + 200*time.Millisecond)
	client.mu.Lock()
	defer client.mu.Unlock()
	if client.reads != 1 {
		t.Fatalf("undelivered marker kept reading: %d", client.reads)
	}
}

func TestReadOnlyTargetOpensAReadOnlySession(t *testing.T) {
	service, client, _ := newFakeService(t)
	round, err := service.Round(context.Background(), "owner-a", "round-a")
	if err != nil {
		t.Fatal(err)
	}
	var asked TargetGrant
	approve := func(grant TargetGrant) error { asked = grant; return nil }
	for _, options := range []TargetOptions{
		{ReadOnly: true, AllowForegroundInput: true},
		{ReadOnly: true, Actions: []nexuscua.ActionKind{nexuscua.ActionTypeText}},
	} {
		if _, err := round.SelectTarget(context.Background(), "Fixture", options, approve); err == nil {
			t.Fatalf("contradictory grant accepted: %#v", options)
		}
	}
	if client.openCalls != 0 {
		t.Fatal("rejected grant opened a session")
	}
	if _, err := round.SelectTarget(context.Background(), "Fixture", TargetOptions{ReadOnly: true}, approve); err != nil {
		t.Fatal(err)
	}
	if !asked.ReadOnly || len(asked.Actions) != 0 {
		t.Fatalf("approval did not describe a read-only grant: %#v", asked)
	}
	if client.manifest.Mode != nexuscua.PermissionReadOnly || len(client.manifest.AllowedActions) != 0 || client.manifest.AllowForegroundInput {
		t.Fatalf("manifest = %#v", client.manifest)
	}
	if !reflect.DeepEqual(client.manifest.ApplicationRefs, []nexuscua.DiscoveryRef{"discovery-1"}) {
		t.Fatalf("applications = %v", client.manifest.ApplicationRefs)
	}
}

func observeForAction(t *testing.T) (*Round, *guideClient, *fakeStage) {
	t.Helper()
	round, client, stage := prepareGuide(t, still)
	if _, err := round.Observe(context.Background(), ObserveInput{}); err != nil {
		t.Fatal(err)
	}
	return round, client, stage
}

func TestPointerLandsBeforeTheActionIsDispatched(t *testing.T) {
	for name, tc := range map[string]struct {
		input ActionInput
		want  assist.Pointer
	}{
		"coordinates": {ActionInput{Kind: "click_point", X: 500, Y: 100, Count: 2}, assist.Pointer{X: 500, Y: 110, Press: 2, Text: "点击"}},
		"element":     {ActionInput{Kind: "invoke_element", ElementRef: "element-1"}, assist.Pointer{X: 235, Y: 95, Press: 1, Text: "点击「Export」"}},
		// The value may be private, so only the control is named.
		"value": {ActionInput{Kind: "set_value", ElementRef: "element-1", Value: "secret"}, assist.Pointer{X: 235, Y: 95, Press: 1, Text: "填写「Export」"}},
	} {
		t.Run(name, func(t *testing.T) {
			round, client, stage := observeForAction(t)
			stage.onPoint = func() {
				if client.performCalls != 0 {
					t.Error("the action ran before its pointer landed")
				}
			}
			if _, err := round.PerformAction(context.Background(), "action-1", tc.input); err != nil {
				t.Fatal(err)
			}
			if client.performCalls != 1 || len(stage.points) != 1 || stage.points[0] != tc.want {
				t.Fatalf("calls=%d points=%#v", client.performCalls, stage.points)
			}
		})
	}
}

func TestActionsNeverDependOnTheStage(t *testing.T) {
	round, client, _ := observeForAction(t)
	round.service.present = func(context.Context) (Presenter, error) { return nil, ErrStageUnavailable }
	if _, err := round.PerformAction(context.Background(), "action-1", ActionInput{Kind: "click_point"}); err != nil || client.performCalls != 1 {
		t.Fatalf("err=%v calls=%d", err, client.performCalls)
	}
}

func TestDeniedActionMovesNothing(t *testing.T) {
	round, client, stage := observeForAction(t)
	denied := errors.New("declined")
	_, err := round.PerformActionWithApproval(context.Background(), "action-1", ActionInput{Kind: "click_point"}, func() error { return denied })
	if !errors.Is(err, denied) || client.performCalls != 0 || len(stage.points) != 0 {
		t.Fatalf("err=%v calls=%d points=%v", err, client.performCalls, stage.points)
	}
}

func TestAnnotateKeepsTheObservationAndClearsBeforeActing(t *testing.T) {
	round, client, stage := observeForAction(t)
	marks := AnnotateInput{Marks: []AreaMark{{X: 0, Y: 0, Width: 500, Height: 500, Style: "ring", Text: "1"}, {X: 900, Y: 900, Width: 100, Height: 100}}}
	if _, err := round.Annotate(context.Background(), "note", marks); err != nil {
		t.Fatal(err)
	}
	first, second := nextMarker(t, stage).mark, nextMarker(t, stage).mark
	if first.Shape != assist.Ring || first.Rect != (nexuscua.ScreenRect{X: 100, Y: 50, Width: 400, Height: 300}) || first.Window == nil ||
		second.Rect != (nexuscua.ScreenRect{X: 820, Y: 590, Width: 80, Height: 60}) || first.Key == second.Key {
		t.Fatalf("marks = %#v %#v", first, second)
	}
	if _, err := round.PerformAction(context.Background(), "action-1", ActionInput{Kind: "click_point"}); err != nil || client.performCalls != 1 {
		t.Fatalf("err=%v calls=%d", err, client.performCalls)
	}
	if gone := nextMarker(t, stage); gone.mark != nil {
		t.Fatalf("stale annotation survived: %#v", gone.mark)
	}
	for _, bad := range []AreaMark{{X: 900, Width: 200, Height: 10}, {Width: 0, Height: 10}, {Width: 10, Height: 10, Style: "laser"}} {
		if _, err := round.Annotate(context.Background(), "bad", AnnotateInput{Marks: []AreaMark{bad}}); err == nil {
			t.Fatalf("accepted %#v", bad)
		}
	}
}
