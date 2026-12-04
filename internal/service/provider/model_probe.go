// INPUT: Explicit model test, exact configuration version and optional single capability.
// OUTPUT: Independent, configuration-bound observations; failed checks never become denials.
// POS: Probe orchestration and shared bounded HTTP transport, not an Agent Session.
package provider

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	_ "image/gif"
	_ "image/jpeg"
	"image/png"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"
	"time"

	providerstore "github.com/nexus-research-lab/nexus/internal/storage/provider"
)

const capabilityProbeTimeout = 25 * time.Second

func (s *Service) runModelTest(ctx context.Context, item providerstore.Entity, modelID string, expectedVersion int64) (*TestResult, error) {
	return s.runCapabilityTests(ctx, item, modelID, expectedVersion, "")
}

func (s *Service) runCapabilityTests(ctx context.Context, item providerstore.Entity, modelID string, version int64, capability string) (*TestResult, error) {
	if version != item.ConfigurationVersion {
		return nil, ErrConfigurationVersionConflict
	}
	modelID = normalizeModelID(modelID)
	if modelID == "" || (capability != "" && capability != "all" && !validProbeCapability(capability)) {
		return nil, fmt.Errorf("%w: invalid model or capability", ErrInvalidInput)
	}
	model, err := s.getModelByID(ctx, item.ID, modelID)
	if err != nil {
		return nil, err
	}
	if model == nil {
		model = &providerstore.ModelEntity{ProviderID: item.ID, ModelID: modelID, ProviderOptionsJSON: "{}"}
	}
	evidence := modelProbeEvidence{Version: modelProbeVersion, Fingerprint: modelProbeFingerprint(item, *model), TestedAt: s.now(), Attempts: map[string]CapabilityProbeResult{}, Verified: map[string]CapabilityProbeResult{}}
	if previous := currentModelProbe(item, *model); previous != nil {
		evidence = *previous
		evidence.TestedAt = s.now()
	}
	if evidence.Attempts == nil {
		evidence.Attempts = map[string]CapabilityProbeResult{}
	}
	if evidence.Verified == nil {
		evidence.Verified = map[string]CapabilityProbeResult{}
	}
	results := map[string]CapabilityProbeResult{}
	record := func(key string, result CapabilityProbeResult) {
		result.TestedAt = s.now()
		results[key] = result
		evidence.Attempts[key] = result
		evidence.Capabilities = mergeObservedCapabilities(evidence.Capabilities, probeCapabilities(key, result))
		if result.State == "supported" || result.State == "unsupported" {
			evidence.Verified[key] = result
		}
	}
	// Explicit all is used by list synchronization and preserves saved selection.
	evidence.PreserveSelection = capability == "all"
	evidence.BaselineAutoJSON = model.CapabilitiesAutoJSON
	evidence.BaselineModelID = model.ID
	keys := []string{capability}
	if capability == "" || capability == "all" {
		keys = probeCapabilityKeys
	}
	type check struct {
		key    string
		result CapabilityProbeResult
	}
	checks := make(chan check, len(keys))
	for _, key := range keys {
		go func(key string) {
			checks <- check{key, s.probeCapability(ctx, item, *model, key)}
		}(key)
	}
	for range keys {
		result := <-checks
		record(result.key, result.result)
	}
	var testErr error
	primary := capability
	if primary == "" || primary == "all" {
		primary = "text_output"
		if item.ProviderKind == ProviderKindImageGeneration {
			primary = "image_output"
		}
		if model.Category == "embedding" {
			primary = "embedding"
		}
	}
	if result := results[primary]; result.State != "supported" {
		testErr = fmt.Errorf("能力测试未完成: %s", result.Reason)
	}
	result, err := s.persistTestResult(ctx, item, modelID, testErr, version, &evidence)
	if result != nil {
		result.CapabilityResults = results
	}
	return result, err
}

func (s *Service) probeCapability(ctx context.Context, item providerstore.Entity, model providerstore.ModelEntity, capability string) CapabilityProbeResult {
	limit := capabilityProbeTimeout
	if capability == "image_output" || capability == "image_editing" {
		limit = 120 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	switch capability {
	case "text_output":
		result, _ := s.probeText(ctx, item, model)
		return result
	case "vision":
		return s.checkVision(ctx, item, model)
	case "tool_calling":
		return s.checkTools(ctx, item, model)
	case "reasoning":
		return s.checkReasoning(ctx, item, model)
	case "embedding":
		return s.checkEmbedding(ctx, item, model)
	case "image_output", "image_editing":
		return s.checkImage(ctx, item, model, capability)
	}
	return probeResult("unknown", "route_unavailable")
}

func (s *Service) probeText(ctx context.Context, item providerstore.Entity, model providerstore.ModelEntity) (CapabilityProbeResult, probeResponse) {
	if item.ProviderKind != ProviderKindLLM {
		return probeResult("unknown", "route_unavailable"), probeResponse{}
	}
	payload, err := minimalPayload(item, model.ModelID)
	if err != nil {
		return probeResult("error", "invalid_configuration"), probeResponse{}
	}
	payload = applyProbeOptions(payload, model)
	status, body, err := s.sendProbeRequest(ctx, item, payload)
	if failure := probeFailure(status, body, err, "text_output"); failure != nil {
		return *failure, probeResponse{}
	}
	response := parseProbeResponse(body, item.APIFormat)
	if response.Valid && response.Text != "" {
		return probeResult("supported", "text_response"), response
	}
	return probeResult("unknown", "no_text_evidence"), response
}

func applyProbeOptions(payload []byte, model providerstore.ModelEntity) []byte {
	var fields map[string]any
	if json.Unmarshal(payload, &fields) != nil {
		return payload
	}
	// Model options cannot replace probe identity, challenge content, tools or budgets.
	options := decodeProviderOptions(model.ProviderOptionsJSON)
	for key, value := range fields {
		options[key] = value
	}
	encoded, err := json.Marshal(options)
	if err != nil {
		return payload
	}
	return encoded
}

func (s *Service) sendProbeRequest(ctx context.Context, item providerstore.Entity, payload []byte) (int, []byte, error) {
	if err := validateModelEndpoint(item); err != nil {
		return 0, nil, err
	}
	return s.sendProbeRequestTo(ctx, item, endpointURL(item, item.APIFormat), payload)
}

func (s *Service) sendProbeRequestTo(ctx context.Context, item providerstore.Entity, endpoint string, payload []byte) (int, []byte, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return 0, nil, err
	}
	applyProviderHeaders(request, item)
	request.Header.Set("Content-Type", "application/json")
	response, err := s.client.Do(request)
	if err != nil {
		return 0, nil, err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, (1<<20)+1))
	if err != nil {
		return 0, nil, err
	}
	if len(body) > 1<<20 {
		return 0, nil, fmt.Errorf("probe response too large")
	}
	return response.StatusCode, body, nil
}

// Only protocol-specific machine rejections are capability denials.
func probeFailure(status int, body []byte, err error, capability string) *CapabilityProbeResult {
	result := probeResult("error", "request_failed")
	if err != nil {
		result.Reason = "network_or_timeout"
		return &result
	}
	if probeExplicitlyUnsupported(status, body, capability) {
		result = probeResult("unsupported", "explicit_protocol_denial")
		return &result
	}
	switch status {
	case 401, 403:
		result.Reason = "authentication_or_permission"
		return &result
	case 429:
		result.Reason = "quota_or_rate_limit"
		return &result
	}
	if status < 200 || status >= 300 {
		return &result
	}
	var envelope struct {
		Error  json.RawMessage `json:"error"`
		Status string          `json:"status"`
	}
	if json.Unmarshal(body, &envelope) == nil && ((len(envelope.Error) > 0 && string(envelope.Error) != "null") || envelope.Status == "failed") {
		result.Reason = "provider_error"
		return &result
	}
	return nil
}

func probeExplicitlyUnsupported(status int, body []byte, capability string) bool {
	if status != 400 && status != 422 {
		return false
	}
	var wire struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if json.Unmarshal(body, &wire) != nil {
		return false
	}
	codes := map[string][]string{
		"vision":       {"image_input_not_supported", "vision_not_supported"},
		"tool_calling": {"tool_calling_not_supported", "tools_not_supported"},
		"reasoning":    {"reasoning_not_supported"},
		"embedding":    {"embeddings_not_supported", "embedding_not_supported"},
		"text_output":  {"text_output_not_supported"},
	}
	for _, code := range codes[capability] {
		if strings.EqualFold(wire.Error.Code, code) {
			return true
		}
	}
	return false
}

type CapabilityProbeResult struct {
	State    string    `json:"state"`
	Reason   string    `json:"reason,omitempty"`
	TestedAt time.Time `json:"tested_at"`
}

type ImageProbeRequest struct {
	Config ImageConfig
	Edit   bool
	Prompt string
	Image  []byte
}

type ImageProbeAdapter func(context.Context, ImageProbeRequest) ([]byte, error)

func (s *Service) SetImageProbeAdapter(adapter ImageProbeAdapter) { s.imageProbe = adapter }

var probeCapabilityKeys = []string{"text_output", "vision", "tool_calling", "reasoning", "image_output", "image_editing", "embedding"}

func validProbeCapability(capability string) bool {
	switch capability {
	case "text_output", "vision", "tool_calling", "reasoning", "image_output", "image_editing", "embedding":
		return true
	}
	return false
}

func probeCapabilities(capability string, result CapabilityProbeResult) ModelCapabilities {
	if result.State != "supported" && result.State != "unsupported" {
		return ModelCapabilities{}
	}
	value := adviceBool(result.State == "supported")
	var c ModelCapabilities
	switch capability {
	case "text_output":
		c.TextOutput = value
	case "vision":
		c.Vision = value
	case "tool_calling":
		c.ToolCalling = value
	case "reasoning":
		c.Reasoning = value
	case "image_output":
		c.ImageOutput = value
	case "image_editing":
		c.ImageEditing = value
	case "embedding":
		c.Embedding = value
	}
	return c
}

func probeResult(state, reason string) CapabilityProbeResult {
	return CapabilityProbeResult{State: state, Reason: reason}
}

// ProbeExecutionError transports a sanitized outcome from a production adapter.
type ProbeExecutionError struct{ Result CapabilityProbeResult }

func (e *ProbeExecutionError) Error() string { return e.Result.Reason }

func (s *Service) TestModelCapability(ctx context.Context, provider, model, capability string, expectedVersion *int64, public bool) (*TestResult, error) {
	if capability != "all" && !validProbeCapability(capability) {
		return nil, fmt.Errorf("%w: unknown capability", ErrInvalidInput)
	}
	lookup := s.requireProvider
	if public {
		lookup = s.requirePublicProvider
	}
	item, err := lookup(ctx, provider)
	if err != nil {
		return nil, err
	}
	if !public {
		if err = s.requireProviderManagement(ctx, *item); err != nil {
			return nil, err
		}
	}
	version := item.ConfigurationVersion
	if expectedVersion != nil {
		version = *expectedVersion
	}
	return s.runCapabilityTests(ctx, *item, model, version, capability)
}

func newVisionProbeImage() (data, answer string, err error) {
	var random [9]byte
	if _, err = rand.Read(random[:]); err != nil {
		return "", "", err
	}
	palette := []color.RGBA{{220, 25, 25, 255}, {20, 160, 40, 255}, {25, 50, 220, 255}, {245, 215, 15, 255}}
	canvas := image.NewRGBA(image.Rect(0, 0, 192, 192))
	draw.Draw(canvas, canvas.Bounds(), image.White, image.Point{}, draw.Src)
	for i, value := range random {
		index := int(value % 4)
		x, y := (i%3)*64, (i/3)*64
		draw.Draw(canvas, image.Rect(x+4, y+4, x+60, y+60), image.NewUniform(palette[index]), image.Point{}, draw.Src)
		answer += string(rune('1' + index))
	}
	var encoded bytes.Buffer
	if err = png.Encode(&encoded, canvas); err != nil {
		return "", "", err
	}
	return base64.StdEncoding.EncodeToString(encoded.Bytes()), answer, nil
}

func (s *Service) checkEmbedding(ctx context.Context, item providerstore.Entity, model providerstore.ModelEntity) CapabilityProbeResult {
	if item.ProviderKind != ProviderKindLLM || (item.APIFormat != APIFormatChatCompletions && item.APIFormat != APIFormatResponses) {
		return probeResult("unknown", "route_unavailable")
	}
	nonce, err := probeNonce()
	if err != nil {
		return probeResult("error", "fixture_failed")
	}
	raw, _ := json.Marshal(map[string]any{"model": model.ModelID, "input": []string{"A red apple on a table. " + nonce, "Quantum gravity describes spacetime. " + nonce}, "encoding_format": "float"})
	status, body, err := s.sendProbeRequestTo(ctx, item, embeddingProbeEndpoint(item), raw)
	if failure := probeFailure(status, body, err, "embedding"); failure != nil {
		return *failure
	}
	if validEmbeddingProbe(body) {
		return probeResult("supported", "embedding_vectors")
	}
	return probeResult("unknown", "invalid_embedding_evidence")
}

func validEmbeddingProbe(body []byte) bool {
	var wire struct {
		Data []struct {
			Index     *int      `json:"index"`
			Embedding []float64 `json:"embedding"`
		} `json:"data"`
	}
	if json.Unmarshal(body, &wire) != nil || len(wire.Data) != 2 {
		return false
	}
	vectors := [2][]float64{}
	for _, row := range wire.Data {
		if row.Index == nil || *row.Index < 0 || *row.Index > 1 || vectors[*row.Index] != nil || len(row.Embedding) == 0 || len(row.Embedding) > 65536 {
			return false
		}
		nonzero := false
		for _, value := range row.Embedding {
			if math.IsNaN(value) || math.IsInf(value, 0) {
				return false
			}
			nonzero = nonzero || value != 0
		}
		if !nonzero {
			return false
		}
		vectors[*row.Index] = row.Embedding
	}
	if len(vectors[0]) != len(vectors[1]) {
		return false
	}
	for i, value := range vectors[0] {
		if value != vectors[1][i] {
			return true
		}
	}
	return false
}

// embeddingProbeEndpoint 复用配置端点和 Azure 鉴权，保留 query 与 deployment identity。
func embeddingProbeEndpoint(item providerstore.Entity) string {
	base := item.BaseURL
	parsed, err := url.Parse(base)
	if err != nil {
		return joinEndpointURL(base, "/embeddings")
	}
	for _, suffix := range []string{"/chat/completions", "/responses", "/embeddings"} {
		if strings.HasSuffix(strings.TrimRight(parsed.Path, "/"), suffix) {
			parsed.Path = strings.TrimSuffix(strings.TrimRight(parsed.Path, "/"), suffix)
			parsed.RawPath = ""
			return joinEndpointURL(parsed.String(), "/embeddings")
		}
	}
	if IsAzureOpenAIEndpoint(base) && !strings.Contains(strings.ToLower(parsed.Path), "/deployments/") {
		resolved, _ := url.Parse(azureResponsesEndpointURL(base))
		resolved.Path = strings.TrimSuffix(resolved.Path, "/responses") + "/embeddings"
		return resolved.String()
	}
	return joinEndpointURL(base, "/embeddings")
}

const modelProbeVersion = 2

type modelProbeEvidence struct {
	BaselineAutoJSON  string                           `json:"-"`
	BaselineModelID   string                           `json:"-"`
	PreserveSelection bool                             `json:"-"`
	Attempts          map[string]CapabilityProbeResult `json:"attempts,omitempty"`
	Verified          map[string]CapabilityProbeResult `json:"verified,omitempty"`
	Version           int                              `json:"version"`
	Fingerprint       string                           `json:"fingerprint"`
	TestedAt          time.Time                        `json:"tested_at"`
	Capabilities      ModelCapabilities                `json:"capabilities"`
}

// The aggregate revision guards the write; this identity keeps evidence valid
// across cosmetic changes but invalidates it when the actual route changes.
func modelProbeFingerprint(item providerstore.Entity, model providerstore.ModelEntity) string {
	return capabilityFingerprint([]any{modelProbeVersion, modelFactsFingerprint(item, model.ModelID), decodeProviderOptions(model.ProviderOptionsJSON)})
}

func modelFactsFingerprint(item providerstore.Entity, modelID string) string {
	return capabilityFingerprint([]any{item.ID, item.OwnerUserID, item.Visibility,
		item.ProviderKind, item.PresetKey, item.APIFormat, item.BaseURL,
		item.AuthToken, item.ModelsPath, normalizeModelID(modelID),
	})
}

func capabilityFingerprint(value any) string {
	payload, _ := json.Marshal(value)
	digest := sha256.Sum256(payload)
	return hex.EncodeToString(digest[:])
}

func encodeScopedModelFacts(item providerstore.Entity, modelID string, capabilities ModelCapabilities) string {
	payload, _ := json.Marshal(struct {
		ModelCapabilities
		FactsVersion int    `json:"facts_version"`
		Fingerprint  string `json:"route_fingerprint"`
	}{capabilities, 1, modelFactsFingerprint(item, modelID)})
	return string(payload)
}

func scopedModelFacts(item providerstore.Entity, model providerstore.ModelEntity) ModelCapabilities {
	var metadata struct {
		Fingerprint string `json:"route_fingerprint"`
	}
	_ = json.Unmarshal([]byte(model.CapabilitiesAutoJSON), &metadata)
	if metadata.Fingerprint != "" && metadata.Fingerprint != modelFactsFingerprint(item, model.ModelID) {
		return ModelCapabilities{}
	}
	return decodeModelAutoCapabilities(model.CapabilitiesAutoJSON)
}

func currentModelProbe(item providerstore.Entity, model providerstore.ModelEntity) *modelProbeEvidence {
	var stored struct {
		Probe *modelProbeEvidence `json:"probe"`
	}
	_ = json.Unmarshal([]byte(model.CapabilitiesAutoJSON), &stored)
	if stored.Probe == nil || stored.Probe.Version != modelProbeVersion ||
		stored.Probe.Fingerprint != modelProbeFingerprint(item, model) {
		return nil
	}
	return stored.Probe
}

func withModelProbe(raw string, evidence modelProbeEvidence) string {
	var stored map[string]json.RawMessage
	if json.Unmarshal([]byte(raw), &stored) != nil || stored == nil {
		stored = map[string]json.RawMessage{}
	}
	// Do not upgrade unversioned remote guesses while adding independent evidence.
	stored["probe"], _ = json.Marshal(evidence)
	payload, _ := json.Marshal(stored)
	return string(payload)
}

func mergeObservedCapabilities(previous, observed ModelCapabilities) ModelCapabilities {
	choose := func(old, next *bool) *bool {
		if next != nil {
			return next
		}
		return old
	}
	return ModelCapabilities{
		TextOutput:   choose(previous.TextOutput, observed.TextOutput),
		Vision:       choose(previous.Vision, observed.Vision),
		ToolCalling:  choose(previous.ToolCalling, observed.ToolCalling),
		Reasoning:    choose(previous.Reasoning, observed.Reasoning),
		ImageOutput:  choose(previous.ImageOutput, observed.ImageOutput),
		ImageEditing: choose(previous.ImageEditing, observed.ImageEditing),
		Embedding:    choose(previous.Embedding, observed.Embedding),
	}
}

func (s *Service) checkImage(ctx context.Context, item providerstore.Entity, model providerstore.ModelEntity, capability string) CapabilityProbeResult {
	route, ok := imageRuntimeProvider(item)
	if !ok || !supportedImageRoute(route.APIFormat) || s.imageProbe == nil {
		return probeResult("unknown", "route_unavailable")
	}
	edit := capability == "image_editing"
	if edit && (route.APIFormat == APIFormatModelScopeImageGeneration || item.PresetKey == presetDoubao) {
		return probeResult("unknown", "route_unavailable")
	}
	request := ImageProbeRequest{Config: ImageConfig{Provider: item.Provider, APIFormat: route.APIFormat, BaseURL: route.BaseURL, AuthToken: route.AuthToken, Model: model.ModelID, ProviderOptions: decodeProviderOptions(model.ProviderOptionsJSON)}, Edit: edit,
		Prompt: "Generate a simple flat geometric illustration of three colored squares on a white background. No text."}
	answer := ""
	if edit {
		encoded, pattern, err := newVisionProbeImage()
		if err != nil {
			return probeResult("error", "fixture_failed")
		}
		request.Image, _ = base64.StdEncoding.DecodeString(encoded)
		answer = pattern
		request.Prompt = "Edit this 3 by 3 color grid. Change ONLY the center cell to magenta (#ff00ff). Preserve the other eight cell colors, their order, white gutters and grid geometry. Return the edited image."
	}
	payload, err := s.imageProbe(ctx, request)
	if err != nil {
		var failure *ProbeExecutionError
		if errors.As(err, &failure) {
			return failure.Result
		}
		return probeResult("error", "image_request_failed")
	}
	decoded, ok := decodeProbeImage(payload)
	if !ok {
		return probeResult("unknown", "invalid_image_evidence")
	}
	if edit && !verifyProbeEdit(decoded, answer) {
		return probeResult("unknown", "edit_semantics_unverified")
	}
	reason := "decoded_image"
	if edit {
		reason = "verified_image_edit"
	}
	return probeResult("supported", reason)
}

func decodeProbeImage(payload []byte) (image.Image, bool) {
	if len(payload) == 0 || len(payload) > 25<<20 {
		return nil, false
	}
	config, _, err := image.DecodeConfig(bytes.NewReader(payload))
	if err != nil || config.Width < 1 || config.Height < 1 || int64(config.Width)*int64(config.Height) > 20_000_000 {
		return nil, false
	}
	decoded, _, err := image.Decode(bytes.NewReader(payload))
	return decoded, err == nil
}

// Check multiple inner-cell samples, tolerating resolution/codec changes.
// An unchanged source, unrelated generated image or correct center alone cannot pass.
func verifyProbeEdit(canvas image.Image, answer string) bool {
	if len(answer) != 9 {
		return false
	}
	bounds := canvas.Bounds()
	for cell := 0; cell < 9; cell++ {
		expected := answer[cell]
		if cell == 4 {
			expected = '5'
		}
		for _, offset := range [][2]int{{40, 40}, {60, 40}, {40, 60}, {60, 60}} {
			x := bounds.Min.X + ((cell%3)*100+offset[0])*bounds.Dx()/300
			y := bounds.Min.Y + ((cell/3)*100+offset[1])*bounds.Dy()/300
			r, g, b, a := canvas.At(x, y).RGBA()
			if a < 50000 {
				return false
			}
			color := byte('0')
			switch {
			case r > 40000 && b > 40000 && g < 26000:
				color = '5'
			case r > 40000 && g > 35000 && b < 26000:
				color = '4'
			case r > 35000 && r > g*2 && r > b*2:
				color = '1'
			case g > 25000 && g > r*2 && g > b*2:
				color = '2'
			case b > 35000 && b > r*2 && b > g*2:
				color = '3'
			}
			if color != expected {
				return false
			}
		}
	}
	return strings.TrimSpace(answer) != ""
}
