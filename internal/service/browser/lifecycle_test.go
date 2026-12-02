package browser

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"
)

func TestStatusDoesNotClaimRetainedConnectionIsHealthy(t *testing.T) {
	service := NewService()
	id, detach := service.Attach(Handshake{ExtensionVersion: "0.8.5", BrowserName: "Chrome", Instance: "browser", Generation: "generation"}, func(context.Context, any) error { return nil }, nil)
	defer detach()
	if service.Status()["execution_state"] != "unverified" {
		t.Fatal("connection falsely marked healthy")
	}
	service.ObserveHealth(id, map[string]any{"execution_state": "recovery_required"})
	if service.Status()["execution_state"] != "recovery_required" {
		t.Fatal("missing recovery state")
	}
}

func TestResolvedOldConnectionCannotRepopulateSessionAfterReplacement(t *testing.T) {
	service := NewService()
	oldID, _ := service.Attach(Handshake{ExtensionVersion: "0.8.5", BrowserName: "Chrome", Instance: "browser", Generation: "old"}, func(context.Context, any) error { return nil }, nil)
	_, detach := service.Attach(Handshake{ExtensionVersion: "0.8.5", BrowserName: "Chrome", Instance: "browser", Generation: "new"}, func(context.Context, any) error { return nil }, nil)
	defer detach()
	receipt := commandResult{clientID: oldID, instance: "browser", data: map[string]any{"tab_id": 42, "tab_ref": "old-ref"}}
	service.updateSession(receipt, "s", "r", "navigate", nil)
	if _, exists := service.sessions["s"]; exists {
		t.Fatal("old command repopulated replacement session")
	}
}

func TestCommandProgressUsesConfiguredLoggerWithoutArguments(t *testing.T) {
	var output bytes.Buffer
	service := NewService()
	service.SetLogger(slog.New(slog.NewJSONHandler(&output, &slog.HandlerOptions{Level: slog.LevelDebug})))
	id, detach := service.Attach(Handshake{ExtensionVersion: "0.8.6", BrowserName: "Chrome", Instance: "browser", Generation: "generation"}, func(context.Context, any) error { return nil }, nil)
	defer detach()
	service.pending["test"] = pendingCommand{waiter: make(chan commandResponse, 1), instance: "browser"}
	if !service.ObserveProgress(id, "test", map[string]any{"stage": "api_start", "method": "Input.dispatchMouseEvent", "elapsed_ms": 1, "params": "private-script"}) {
		t.Fatal("progress rejected")
	}
	if !strings.Contains(output.String(), "Input.dispatchMouseEvent") || strings.Contains(output.String(), "private-script") {
		t.Fatalf("unexpected diagnostics: %s", output.String())
	}
}
