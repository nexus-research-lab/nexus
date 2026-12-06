// rewrite_test.go 覆盖编辑最后一条用户消息后重跑的配置来源与工具面。
package dm

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	sdkmcp "github.com/nexus-research-lab/nexus-agent-sdk-bridge/mcp"
	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	sdkprotocol "github.com/nexus-research-lab/nexus-agent-sdk-bridge/protocol"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	permissionctx "github.com/nexus-research-lab/nexus/internal/runtime/permission"
)

// TestRewriteKeepsTrustedToolSurface 用户编辑最后一条消息重跑时，本轮与普通发送一样是可信的用户入口：
// MCP 来源保持 agent、工具面指纹不变（指纹一变，续接时会 fork 出新 SDK session，旧 transcript 的 UUID 删不掉，旧消息留在历史里），
// 被改写轮次的 transcript 消息在同一 SDK session 删除。
func TestRewriteKeepsTrustedToolSurface(t *testing.T) {
	cfg := newDMTestConfig(t)
	client := newFakeDMClient()
	factory := &fakeDMFactory{client: client}
	runtimeManager := runtimectx.NewManagerWithFactory(factory)
	permission := permissionctx.NewContext()
	service := NewService(cfg, newDMAgentService(t, cfg), runtimeManager, permission)
	service.SetInboxStore(newDMInboxStore(t, cfg))
	sources := make(chan string, 4)
	// 只有可信的用户轮次才挂这组工具，与主智能体的线程工具一样随可信来源出现。
	service.SetMCPServerBuilder(func(
		_ context.Context,
		_ *protocol.Agent,
		_ string,
		_ string,
		sourceContextType string,
		_ string,
		_ string,
		_ *atomic.Int64,
		_ sdkpermission.Mode,
	) map[string]sdkmcp.ServerConfig {
		sources <- sourceContextType
		if sourceContextType != "agent" {
			return nil
		}
		return map[string]sdkmcp.ServerConfig{
			"nexus": sdkmcp.SDKServerConfig{Name: "nexus", Instance: connectorToolSurfaceTestServer{}},
		}
	})
	sessionKey := "agent:nexus:ws:dm:rewrite-trusted"
	sender := newDMTestSender("sender-rewrite-trusted")
	permission.BindSession(sessionKey, sender)
	cleanupDMRuntimeSession(t, runtimeManager, sessionKey)

	finish := func(id string) {
		client.messages <- sdkprotocol.ReceivedMessage{
			Type:      sdkprotocol.MessageTypeAssistant,
			SessionID: client.sessionID,
			UUID:      "assistant-" + id,
			Assistant: &sdkprotocol.AssistantMessage{Message: sdkprotocol.ConversationEnvelope{
				ID:         "assistant-" + id,
				Model:      "sonnet",
				StopReason: "end_turn",
				Content:    []sdkprotocol.ContentBlock{sdkprotocol.TextBlock{Text: "回答 " + id}},
			}},
		}
		client.messages <- sdkprotocol.ReceivedMessage{
			Type:      sdkprotocol.MessageTypeResult,
			SessionID: client.sessionID,
			UUID:      "result-" + id,
			Result:    &sdkprotocol.ResultMessage{Subtype: "success", DurationMS: 1, NumTurns: 1},
		}
	}
	run := func(start func() error, id string) {
		t.Helper()
		done := make(chan error, 1)
		go func() { done <- start() }()
		waitForEvent(t, sender.events, protocol.EventTypeRoundStatus, "running")
		finish(id)
		waitForEvent(t, sender.events, protocol.EventTypeRoundStatus, "finished")
		if err := <-done; err != nil {
			t.Fatalf("第 %s 轮失败: %v", id, err)
		}
	}

	run(func() error {
		return service.HandleChat(context.Background(), Request{
			SessionKey:                  sessionKey,
			Content:                     "第一版问题",
			RoundID:                     "round-1",
			TrustedConfigurationContext: true,
		})
	}, "1")
	waitForDMRuntimeIdle(t, runtimeManager, sessionKey)

	sessionValue, workspacePath := mustFindDMSession(t, service, cfg, sessionKey)
	sessionID := stringPointer(t, sessionValue.SessionID)
	firstToolSurface, _ := sessionValue.Options[protocol.OptionRuntimeToolSurfaceFingerprint].(string)
	base := time.Now().Add(-2 * time.Second).UTC()
	writeTranscriptFixture(t, workspacePath, sessionID, []map[string]any{
		{
			"type": "user", "uuid": "transcript-user-1", "sessionId": sessionID, "cwd": workspacePath,
			"timestamp": base.Format(time.RFC3339Nano),
			"message":   map[string]any{"role": "user", "content": "第一版问题"},
		},
		{
			"type": "assistant", "uuid": "assistant-1", "parentUuid": "transcript-user-1", "sessionId": sessionID, "cwd": workspacePath,
			"timestamp": base.Add(200 * time.Millisecond).Format(time.RFC3339Nano),
			"message":   map[string]any{"role": "assistant", "content": []map[string]any{{"type": "text", "text": "回答 1"}}},
		},
	})

	run(func() error {
		return service.HandleRewriteLastUserMessage(context.Background(), RewriteRequest{
			SessionKey:                  sessionKey,
			TargetRoundID:               "round-1",
			Content:                     "第二版问题",
			ClientRequestID:             "request-rewrite",
			ClientMessageID:             "client-rewrite",
			TrustedConfigurationContext: true,
		})
	}, "2")

	for index, want := range []string{"agent", "agent"} {
		select {
		case got := <-sources:
			if got != want {
				t.Fatalf("第 %d 轮 MCP 来源 = %q, want %q", index+1, got, want)
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("第 %d 轮没有构建 MCP server", index+1)
		}
	}
	// 工具面指纹一变，下次续接就会从旧 transcript fork 出新 SDK session。
	rewritten, _ := mustFindDMSession(t, service, cfg, sessionKey)
	if got, _ := rewritten.Options[protocol.OptionRuntimeToolSurfaceFingerprint].(string); firstToolSurface == "" || got != firstToolSurface {
		t.Fatalf("编辑重跑改变了工具面指纹: before=%q after=%q", firstToolSurface, got)
	}
	client.mu.Lock()
	removed := append([][]string(nil), client.removeMessages...)
	client.mu.Unlock()
	if len(removed) != 1 || len(removed[0]) != 2 || removed[0][0] != "transcript-user-1" || removed[0][1] != "assistant-1" {
		t.Fatalf("应在同一 SDK session 删掉被改写轮次的 transcript 消息: %+v", removed)
	}
}

// TestRewriteRemovesTailFromForkedTranscript 工具面在两轮之间变化（如 Connector 选择变了）时，编辑重跑连接 runtime
// 会从旧 transcript fork 出新 SDK session，复制过去的消息换了 UUID。删除必须按本轮实际续写的新 transcript 定位，
// 否则旧 UUID 删不到任何东西，被改写的旧消息会以无 marker 的 transcript 轮次留在历史里。
func TestRewriteRemovesTailFromForkedTranscript(t *testing.T) {
	const (
		sourceSessionID = "11111111-1111-4111-8111-111111111111"
		forkedSessionID = "22222222-2222-4222-8222-222222222222"
	)
	cfg := newDMTestConfig(t)
	sourceClient := newFakeDMClient()
	sourceClient.sessionID = sourceSessionID
	// nxs 连接即物化 fork 并公布新 SDK session。
	forkedClient := newFakeDMClient()
	forkedClient.sessionID = forkedSessionID
	factory := &fakeDMFactory{clients: []*fakeDMClient{sourceClient, forkedClient}}
	runtimeManager := runtimectx.NewManagerWithFactory(factory)
	permission := permissionctx.NewContext()
	service := NewService(cfg, newDMAgentService(t, cfg), runtimeManager, permission)
	service.SetInboxStore(newDMInboxStore(t, cfg))
	var surfaceChanged atomic.Bool
	service.SetMCPServerBuilder(func(
		_ context.Context,
		_ *protocol.Agent,
		_ string,
		_ string,
		_ string,
		_ string,
		_ string,
		_ *atomic.Int64,
		_ sdkpermission.Mode,
	) map[string]sdkmcp.ServerConfig {
		if !surfaceChanged.Load() {
			return nil
		}
		return map[string]sdkmcp.ServerConfig{
			"nexus_feishu_docx": sdkmcp.SDKServerConfig{Name: "nexus_feishu_docx", Instance: connectorToolSurfaceTestServer{}},
		}
	})
	sessionKey := "agent:nexus:ws:dm:rewrite-fork"
	sender := newDMTestSender("sender-rewrite-fork")
	permission.BindSession(sessionKey, sender)
	cleanupDMRuntimeSession(t, runtimeManager, sessionKey)

	run := func(start func() error, client *fakeDMClient, id string) {
		t.Helper()
		done := make(chan error, 1)
		go func() { done <- start() }()
		waitForEvent(t, sender.events, protocol.EventTypeRoundStatus, "running")
		client.messages <- sdkprotocol.ReceivedMessage{
			Type:      sdkprotocol.MessageTypeResult,
			SessionID: client.sessionID,
			UUID:      "result-" + id,
			Result:    &sdkprotocol.ResultMessage{Subtype: "success", DurationMS: 1, NumTurns: 1},
		}
		waitForEvent(t, sender.events, protocol.EventTypeRoundStatus, "finished")
		if err := <-done; err != nil {
			t.Fatalf("第 %s 轮失败: %v", id, err)
		}
	}
	workspacePath := dmMainWorkspacePath(cfg)
	base := time.Now().Add(-2 * time.Second).UTC()
	writeRound := func(sessionID string, prefix string) {
		writeTranscriptFixture(t, workspacePath, sessionID, []map[string]any{
			{
				"type": "user", "uuid": prefix + "-user", "sessionId": sessionID, "cwd": workspacePath,
				"timestamp": base.Format(time.RFC3339Nano),
				"message":   map[string]any{"role": "user", "content": "第一版问题"},
			},
			{
				"type": "assistant", "uuid": prefix + "-assistant", "parentUuid": prefix + "-user", "sessionId": sessionID, "cwd": workspacePath,
				"timestamp": base.Add(200 * time.Millisecond).Format(time.RFC3339Nano),
				"message":   map[string]any{"role": "assistant", "content": []map[string]any{{"type": "text", "text": "回答 1"}}},
			},
		})
	}
	writeRound(sourceSessionID, "source")
	run(func() error {
		return service.HandleChat(context.Background(), Request{
			SessionKey:                  sessionKey,
			Content:                     "第一版问题",
			RoundID:                     "round-1",
			TrustedConfigurationContext: true,
		})
	}, sourceClient, "1")
	waitForDMRuntimeIdle(t, runtimeManager, sessionKey)
	// 空闲回收后工具面变化：下一次连接从旧 transcript fork，fork 出的 transcript 换了 UUID。
	closeCtx, cancelClose := context.WithTimeout(context.Background(), 5*time.Second)
	if err := runtimeManager.CloseSession(closeCtx, sessionKey); err != nil {
		t.Fatalf("关闭 runtime 失败: %v", err)
	}
	cancelClose()
	writeRound(forkedSessionID, "forked")
	surfaceChanged.Store(true)

	run(func() error {
		return service.HandleRewriteLastUserMessage(context.Background(), RewriteRequest{
			SessionKey:                  sessionKey,
			TargetRoundID:               "round-1",
			Content:                     "第二版问题",
			ClientRequestID:             "request-rewrite-fork",
			ClientMessageID:             "client-rewrite-fork",
			TrustedConfigurationContext: true,
		})
	}, forkedClient, "2")

	if options := factory.LastOptions(); !options.Session.Fork || options.Session.ResumeID != sourceSessionID {
		t.Fatalf("编辑重跑应从旧 transcript fork: %+v", options.Session)
	}
	sourceClient.mu.Lock()
	sourceRemoved := append([][]string(nil), sourceClient.removeMessages...)
	sourceClient.mu.Unlock()
	forkedClient.mu.Lock()
	forkedRemoved := append([][]string(nil), forkedClient.removeMessages...)
	forkedClient.mu.Unlock()
	if len(sourceRemoved) != 0 || len(forkedRemoved) != 1 || len(forkedRemoved[0]) != 2 ||
		forkedRemoved[0][0] != "forked-user" || forkedRemoved[0][1] != "forked-assistant" {
		t.Fatalf("应按 fork 后的 transcript 删除被改写轮次: source=%+v forked=%+v", sourceRemoved, forkedRemoved)
	}
}
