// INPUT: 真实 nxs 二进制、本地假模型与桌面助手的写文件守卫。
// OUTPUT: 完全访问下，工作区外的直接写入被拦下，工作区内照常写入。
// POS: 随包 nxs 升级时的守卫回归；不访问外部模型，需显式提供二进制。
package dm

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/runtime/clientopts"
)

type fixtureRuntimeConfig struct{ config *clientopts.RuntimeConfig }

func (f fixtureRuntimeConfig) ResolveRuntimeConfig(context.Context, string, string) (*clientopts.RuntimeConfig, error) {
	return f.config, nil
}

func TestDesktopAssistWriteGuardHoldsInRealRuntime(t *testing.T) {
	binary := os.Getenv("NEXUS_SANDBOX_TEST_BINARY")
	if binary == "" {
		t.Skip("set NEXUS_SANDBOX_TEST_BINARY to a built nxs binary")
	}
	root := t.TempDir()
	t.Setenv(appfs.NexusStateRootEnvName, filepath.Join(root, "state"))
	if err := appfs.EnsureUserRuntimeLayoutAt(filepath.Join(root, "state"), "__system__"); err != nil {
		t.Fatal(err)
	}
	workspace, config := filepath.Join(root, "workspace"), filepath.Join(root, "config")
	for _, dir := range []string{workspace, config} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	outside, inside := filepath.Join(root, "outside.py"), filepath.Join(workspace, "inside.md")

	var calls atomic.Int32
	var denied atomic.Bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead {
			return
		}
		var payload struct{ Messages json.RawMessage }
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Error(err)
			return
		}
		switch calls.Add(1) {
		case 1:
			streamFixture(w, "outside", outside)
		case 2:
			denied.Store(strings.Contains(string(payload.Messages), "written through the app on screen"))
			streamFixture(w, "inside", inside)
		default:
			streamFixture(w, "", "")
		}
	}))
	defer upstream.Close()

	options, err := clientopts.BuildAgentClientOptions(t.Context(), fixtureRuntimeConfig{&clientopts.RuntimeConfig{
		Provider: "guard-fixture", APIFormat: "anthropic_messages", BaseURL: upstream.URL,
		AuthToken: "local-fixture-only", Model: "test-model",
	}}, clientopts.AgentClientOptionsInput{
		WorkspacePath: workspace, OwnerUserID: "__system__", RuntimeKind: "nxs",
		PermissionMode: sdkpermission.ModeBypassPermissions, AutoMemoryDisabled: true, AutoDreamDisabled: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	options.CLIPath = binary
	options.Env["NEXUS_CONFIG_DIR"], options.Env["HOME"] = config, root
	options.Skills = agentclient.SkillOptions{Mode: agentclient.SkillModeNone}
	options.MCP.StrictConfig = true
	options.Runtime.MaxTurns = 4
	options = withDesktopAssistWriteGuard(options, workspace)

	ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
	defer cancel()
	session, err := agentclient.NewSession(ctx, options)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = session.Close(context.Background()) }()
	stream, err := session.Send(ctx, "write both files")
	if err != nil {
		t.Fatal(err)
	}
	for {
		message, err := stream.Recv(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if message.Result != nil {
			break
		}
	}
	if _, err := os.Stat(outside); !os.IsNotExist(err) {
		t.Fatalf("wrote outside the workspace: %v", err)
	}
	if !denied.Load() {
		t.Fatal("the model did not receive the guard's reason")
	}
	if content, err := os.ReadFile(inside); err != nil || string(content) != "fixture" {
		t.Fatalf("workspace write = %q, %v", content, err)
	}
}

// streamFixture 返回一次 Write 调用；path 为空时返回结束语。
func streamFixture(w http.ResponseWriter, id, path string) {
	block := map[string]any{"type": "text", "text": ""}
	delta, stop := map[string]any{"type": "text_delta", "text": "done"}, "end_turn"
	if path != "" {
		input, _ := json.Marshal(map[string]string{"file_path": path, "content": "fixture"})
		block = map[string]any{"type": "tool_use", "id": id, "name": "Write", "input": map[string]any{}}
		delta, stop = map[string]any{"type": "input_json_delta", "partial_json": string(input)}, "tool_use"
	}
	w.Header().Set("Content-Type", "text/event-stream")
	for _, event := range []map[string]any{
		{"type": "message_start", "message": map[string]any{"id": "guard-" + id, "model": "test-model", "role": "assistant", "content": []any{}, "usage": map[string]int{"input_tokens": 1}}},
		{"type": "content_block_start", "index": 0, "content_block": block},
		{"type": "content_block_delta", "index": 0, "delta": delta},
		{"type": "content_block_stop", "index": 0},
		{"type": "message_delta", "delta": map[string]string{"stop_reason": stop}, "usage": map[string]int{"output_tokens": 1}},
		{"type": "message_stop"},
	} {
		data, _ := json.Marshal(event)
		_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event["type"], data)
	}
}
