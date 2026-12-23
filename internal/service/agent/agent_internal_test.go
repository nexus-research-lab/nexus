// agent_internal_test.go 覆盖 Agent 删除协调、情绪状态版本与提示词作用域单元测试。
package agent

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// SetRuntimeEmotionBaseAtVersion 仅在 version 匹配时更新基础情绪。
func SetRuntimeEmotionBaseAtVersion(
	workspacePath string,
	update RuntimeEmotionBaseUpdate,
	expectedVersion int64,
) (RuntimeEmotionView, error) {
	return setRuntimeEmotionBaseAtVersion(workspacePath, update, &expectedVersion)
}

// SetRuntimeEmotionContextAtVersion 仅在 version 匹配时更新指定上下文情绪。
func SetRuntimeEmotionContextAtVersion(
	workspacePath string,
	update RuntimeEmotionContextUpdate,
	expectedVersion int64,
) (RuntimeEmotionView, error) {
	return setRuntimeEmotionContextAtVersion(workspacePath, update, &expectedVersion)
}

func TestRuntimeEmotionVersionCASSerializesConcurrentWriters(t *testing.T) {
	workspace := t.TempDir()
	if err := os.MkdirAll(filepath.Join(workspace, ".agents"), 0o755); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 7, 30, 12, 0, 0, 0, time.UTC)
	initial := LoadRuntimeEmotionView(workspace, "dm:test", now)
	if initial.Version != 1 {
		t.Fatalf("initial emotion version = %d, want 1", initial.Version)
	}

	first, err := SetRuntimeEmotionBaseAtVersion(
		workspace,
		RuntimeEmotionBaseUpdate{
			Mood: "curious", Energy: 7, Valence: 8,
			Description: "ready to explore", Timestamp: now,
		},
		initial.Version,
	)
	if err != nil {
		t.Fatal(err)
	}
	if first.Version != 2 || first.Base.Mood != "curious" {
		t.Fatalf("first CAS result = %+v", first)
	}
	if _, err = SetRuntimeEmotionBaseAtVersion(
		workspace,
		RuntimeEmotionBaseUpdate{
			Mood: "stale", Energy: 1, Valence: 1,
			Description: "must not win", Timestamp: now,
		},
		initial.Version,
	); !errors.Is(err, ErrRuntimeEmotionVersionConflict) {
		t.Fatalf("stale emotion write error = %v", err)
	}

	var wait sync.WaitGroup
	results := make(chan error, 2)
	for _, mood := range []string{"steady", "bright"} {
		wait.Add(1)
		go func() {
			defer wait.Done()
			_, writeErr := SetRuntimeEmotionContextAtVersion(
				workspace,
				RuntimeEmotionContextUpdate{
					ContextID: "dm:test", Mood: mood,
					Valence: 7, Trigger: "concurrent update", Timestamp: now,
				},
				first.Version,
			)
			results <- writeErr
		}()
	}
	wait.Wait()
	close(results)
	successes := 0
	conflicts := 0
	for resultErr := range results {
		switch {
		case resultErr == nil:
			successes++
		case errors.Is(resultErr, ErrRuntimeEmotionVersionConflict):
			conflicts++
		default:
			t.Fatalf("unexpected concurrent emotion error: %v", resultErr)
		}
	}
	if successes != 1 || conflicts != 1 {
		t.Fatalf("emotion concurrent results: successes=%d conflicts=%d", successes, conflicts)
	}
	current := LoadRuntimeEmotionView(workspace, "dm:test", now)
	if current.Version != 3 || current.Context == nil {
		t.Fatalf("final emotion state = %+v", current)
	}
	safe := SafeRuntimeEmotionView(current)
	payload, err := json.Marshal(safe)
	if err != nil {
		t.Fatal(err)
	}
	if safe.StatePath != "" || string(payload) == "" ||
		json.Valid(payload) && containsJSONField(payload, "state_path") {
		t.Fatalf("safe emotion view leaked state path: %s", payload)
	}
}

func containsJSONField(payload []byte, field string) bool {
	var values map[string]any
	if json.Unmarshal(payload, &values) != nil {
		return false
	}
	_, ok := values[field]
	return ok
}

func TestMainAgentPromptBoundariesAndEmotionSuffix(t *testing.T) {
	workspace := t.TempDir()
	svc := &Service{prompts: newPromptBuilder(config.Config{
		DefaultAgentID: "nexus",
		WorkspacePath:  workspace,
	})}
	mainAgent := &protocol.Agent{
		AgentID:       "nexus",
		Name:          "Nexus",
		IsMain:        true,
		WorkspacePath: workspace,
	}
	ctx := context.Background()

	// 主窗口：不带 deliver_files 与静态 Emotion State，保留活泼聊天口吻，底座与前厅路由不重复。
	mainPrompt, err := svc.BuildRuntimePrompt(ctx, mainAgent)
	if err != nil {
		t.Fatalf("BuildRuntimePrompt(main) error = %v", err)
	}
	for _, want := range []string{"start_thread", "banter", "emoji"} {
		if !strings.Contains(mainPrompt, want) {
			t.Fatalf("主窗口提示词缺少 %q", want)
		}
	}
	for _, forbidden := range []string{"nexus.deliver_files", "Emotion State"} {
		if strings.Contains(mainPrompt, forbidden) {
			t.Fatalf("主窗口静态提示词不应包含 %q", forbidden)
		}
	}
	basePrompt := MainWindowBasePrompt()
	for _, duplicated := range []string{"# What to do here", "# Communication"} {
		if strings.Contains(basePrompt, duplicated) {
			t.Fatalf("前厅底座不应重复包含 %q", duplicated)
		}
	}

	// 桌面助手：亲自操作，不带前厅的线程委派规则。
	assistPrompt, err := svc.BuildResidentPrompt(ctx, mainAgent, ResidentPrompt{Kind: ResidentDesktopAssist})
	if err != nil {
		t.Fatalf("BuildResidentPrompt(desktop_assist) error = %v", err)
	}
	assistPrompt += DesktopAssistBasePrompt()
	for _, forbidden := range []string{"start_thread", "message_thread", "front desk", "computer-use"} {
		if strings.Contains(assistPrompt, forbidden) {
			t.Fatalf("桌面助手提示词不应包含 %q", forbidden)
		}
	}
	for _, want := range []string{"`act`", "`risk`", "# Acting with care"} {
		if !strings.Contains(assistPrompt, want) {
			t.Fatalf("桌面助手提示词缺少 %q", want)
		}
	}

	// 项目协调者：同样是前厅，不带 deliver_files / Emotion State / 活泼打趣口吻，长活交给线程。
	projCoordPrompt, err := svc.BuildResidentPrompt(ctx, mainAgent, ResidentPrompt{
		Kind: ResidentProjectCoordinator, WorkDir: workspace, MemoryDir: workspace,
	})
	if err != nil {
		t.Fatalf("BuildResidentPrompt(project_coordinator) error = %v", err)
	}
	if !strings.Contains(projCoordPrompt, "start_thread") || !strings.Contains(projCoordPrompt, "message_thread") {
		t.Fatal("项目协调者提示词缺少线程委派与复用规则")
	}
	for _, forbidden := range []string{"nexus.deliver_files", "Emotion State", "banter", "emoji"} {
		if strings.Contains(projCoordPrompt, forbidden) {
			t.Fatalf("项目协调者静态提示词不应包含 %q", forbidden)
		}
	}

	// 后台线程：保留 deliver_files，不带活泼打趣口吻，在最终回复前调用 close_thread。
	for _, resident := range []ResidentPrompt{
		{Kind: ResidentMainThread},
		{Kind: ResidentProjectThread, WorkDir: workspace, MemoryDir: workspace},
	} {
		prompt, buildErr := svc.BuildResidentPrompt(ctx, mainAgent, resident)
		if buildErr != nil {
			t.Fatalf("BuildResidentPrompt(%s) error = %v", resident.Kind, buildErr)
		}
		if !strings.Contains(prompt, "nexus.deliver_files") {
			t.Fatalf("%s 提示词缺少 nexus.deliver_files 规则", resident.Kind)
		}
		for _, forbidden := range []string{"Emotion State", "banter", "emoji"} {
			if strings.Contains(prompt, forbidden) {
				t.Fatalf("%s 静态提示词不应包含 %q", resident.Kind, forbidden)
			}
		}
		if !strings.Contains(prompt, "call `close_thread` before giving your final reply") {
			t.Fatalf("%s 提示词应要求在最终回复前调用 close_thread", resident.Kind)
		}
		if strings.Contains(prompt, "after your final reply") {
			t.Fatalf("%s 提示词仍存在回复后再关线程的错误时机", resident.Kind)
		}
	}

	// 情绪态指引只在 emotionEnabled 开启时随动态后缀注入。
	if got := svc.BuildRuntimeUserMessageSuffixForContext(ctx, mainAgent, "dm:test", false); got != "" {
		t.Fatalf("emotion 关闭时不应注入动态后缀: %q", got)
	}
	suffix := svc.BuildRuntimeUserMessageSuffixForContext(ctx, mainAgent, "dm:test", true)
	for _, want := range []string{"## Emotion State", "Guidance:"} {
		if !strings.Contains(suffix, want) {
			t.Fatalf("emotion 开启时动态后缀缺少 %q:\n%s", want, suffix)
		}
	}
}
