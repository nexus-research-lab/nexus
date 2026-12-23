// INPUT: a control name or screenshot area from the latest observation.
// OUTPUT: bounded on-screen marks and a location receipt.
// POS: model-facing adapter for read-only guidance; geometry never enters chat history.
package computer

import (
	"context"
	"errors"

	"github.com/nexus-research-lab/nexus/internal/mcp/command"
	"github.com/nexus-research-lab/nexus/internal/service/computeruse"
)

func markStyle() map[string]any {
	return enumProperty("box (default) frames a control, ring circles a small one, arrow points from the side, spotlight dims everything else.", "box", "ring", "arrow", "spotlight")
}

func (r registry) pointTo() command.Operation {
	return command.Operation{
		Name:        "point_to",
		Description: "Mark one control on the user's screen without clicking or moving their pointer. Use it when the user asks where something is. Requires a prior observe with accessibility; pass that element's exact role and name. The mark expires by itself, so always describe the location in words as well. It retires the previous observation: observe again before any action.",
		SearchHint:  "computer point show where highlight guide control 指示 标出 位置 在哪",
		InputSchema: objectSchema(map[string]any{
			"role":  stringProperty("Exact role of the element from the latest observation.", 1, 128),
			"name":  stringProperty("Exact name of the element from the latest observation.", 1, 512),
			"style": markStyle(),
			"text":  stringProperty("Optional short caption in the user's language.", 0, 80),
		}, "role", "name"),
		ReadOnly: true,
		ContextHandler: func(ctx context.Context, input map[string]any, call *command.CallContext) (command.Result, error) {
			var parsed computeruse.GuideInput
			return r.guide(ctx, input, call, &parsed, func(round *computeruse.Round, id string) (map[string]any, error) {
				return round.PointTo(ctx, id, parsed)
			})
		},
	}
}

func (r registry) annotate() command.Operation {
	area := map[string]any{"type": "integer", "minimum": 0, "maximum": 1000}
	return command.Operation{
		Name:        "annotate",
		Description: "Draw up to 6 marks over the observed window, for canvases, charts, images and apps without usable controls, or to number the steps of an explanation. Coordinates are 0..1000 of the latest screenshot. Prefer point_to when the control has a name. Read-only; the observation stays valid.",
		SearchHint:  "computer annotate draw circle arrow teach explain steps 圈出 标注 讲解 教我",
		InputSchema: objectSchema(map[string]any{
			"marks": map[string]any{"type": "array", "minItems": 1, "maxItems": 6, "items": objectSchema(map[string]any{
				"x": area, "y": area, "width": area, "height": area, "style": markStyle(),
				"text": stringProperty("Optional short caption in the user's language.", 0, 80),
			}, "x", "y", "width", "height")},
		}, "marks"),
		ReadOnly: true,
		ContextHandler: func(ctx context.Context, input map[string]any, call *command.CallContext) (command.Result, error) {
			var parsed computeruse.AnnotateInput
			return r.guide(ctx, input, call, &parsed, func(round *computeruse.Round, id string) (map[string]any, error) {
				return round.Annotate(ctx, id, parsed)
			})
		},
	}
}

func (r registry) guide(ctx context.Context, input map[string]any, call *command.CallContext, parsed any,
	show func(*computeruse.Round, string) (map[string]any, error)) (command.Result, error) {
	if err := decodeInput(input, parsed); err != nil {
		return rejected(err), nil
	}
	if call == nil || call.RequestID == "" {
		return rejected(errors.New("Computer Use 标注需要宿主 request_id")), nil
	}
	round, err := r.round(ctx)
	if err != nil {
		return rejected(err), nil
	}
	value, err := show(round, r.roundID+":"+call.RequestID)
	if err != nil {
		return rejected(err), nil
	}
	return structured(value), nil
}
