package room

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

type stubRuntimeSessionCloser struct {
	closeFn func(context.Context, string) error
}

func (s *stubRuntimeSessionCloser) CloseSession(ctx context.Context, sessionKey string) error {
	return s.closeFn(ctx, sessionKey)
}

func sampleRoomRuntimeContexts() []protocol.ConversationContextAggregate {
	return []protocol.ConversationContextAggregate{
		{
			Room: protocol.RoomRecord{
				ID:       "room-1",
				RoomType: protocol.RoomTypeGroup,
			},
			Conversation: protocol.ConversationRecord{
				ID: "conv-1",
			},
			Sessions: []protocol.SessionRecord{
				{AgentID: "agent-a"},
				{AgentID: "agent-b"},
			},
		},
	}
}

func TestCloseConversationRuntimeSessionsRunsConcurrently(t *testing.T) {
	const expectedCalls = 3 // 1 shared + 2 members
	var (
		mu      sync.Mutex
		started int
		keys    []string
	)
	allStarted := make(chan struct{})

	service := &Service{
		runtime: &stubRuntimeSessionCloser{
			closeFn: func(ctx context.Context, sessionKey string) error {
				mu.Lock()
				started++
				keys = append(keys, sessionKey)
				if started == expectedCalls {
					close(allStarted)
				}
				mu.Unlock()

				select {
				case <-allStarted:
					return nil
				case <-ctx.Done():
					return ctx.Err()
				}
			},
		},
	}

	err := service.closeConversationRuntimeSessions(
		context.Background(),
		sampleRoomRuntimeContexts(),
		true,
		nil,
		runtimeClosePolicy{timeout: time.Second, allowBackgroundDrain: false},
	)
	if err != nil {
		t.Fatalf("closeConversationRuntimeSessions() error = %v, want nil", err)
	}
	if len(keys) != expectedCalls {
		t.Fatalf("closed %d sessions (%v), want %d", len(keys), keys, expectedCalls)
	}
}

func TestCloseConversationRuntimePolicyAllowsBackgroundDrainOnTimeout(t *testing.T) {
	service := &Service{
		runtime: &stubRuntimeSessionCloser{
			closeFn: func(ctx context.Context, _ string) error {
				<-ctx.Done()
				return ctx.Err()
			},
		},
	}

	err := service.closeConversationRuntimeSessions(
		context.Background(),
		sampleRoomRuntimeContexts(),
		true,
		nil,
		runtimeClosePolicy{timeout: 20 * time.Millisecond, allowBackgroundDrain: true},
	)
	if err != nil {
		t.Fatalf("tab close timed out session returned error = %v, want nil (background drain)", err)
	}
}

func TestCloseConversationRuntimePolicyPreservesRealErrorsAlongsideTimeout(t *testing.T) {
	cleanupErr := errors.New("process cleanup failed")
	service := &Service{
		runtime: &stubRuntimeSessionCloser{
			closeFn: func(_ context.Context, sessionKey string) error {
				if sessionKey == protocol.BuildRoomSharedSessionKey("conv-1") {
					return errors.Join(cleanupErr, context.DeadlineExceeded)
				}
				return context.DeadlineExceeded
			},
		},
	}

	err := service.closeConversationRuntimeSessions(
		context.Background(),
		sampleRoomRuntimeContexts(),
		true,
		nil,
		runtimeClosePolicy{timeout: 50 * time.Millisecond, allowBackgroundDrain: true},
	)
	if !errors.Is(err, cleanupErr) {
		t.Fatalf("error = %v, want wrapped %v", err, cleanupErr)
	}
}

func TestRoomDeletionClosePolicyPropagatesTimeout(t *testing.T) {
	if roomDeletionRuntimeClosePolicy.allowBackgroundDrain {
		t.Fatal("roomDeletionRuntimeClosePolicy must not ignore timeouts")
	}
	if roomDeletionRuntimeClosePolicy.timeout < 10*time.Second {
		t.Fatalf("roomDeletionRuntimeClosePolicy.timeout = %v, want >= 10s to cover bridge close", roomDeletionRuntimeClosePolicy.timeout)
	}

	service := &Service{
		runtime: &stubRuntimeSessionCloser{
			closeFn: func(ctx context.Context, _ string) error {
				<-ctx.Done()
				return ctx.Err()
			},
		},
	}

	err := service.closeConversationRuntimeSessions(
		context.Background(),
		sampleRoomRuntimeContexts(),
		true,
		nil,
		runtimeClosePolicy{timeout: 20 * time.Millisecond, allowBackgroundDrain: false},
	)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("deletion close error = %v, want context.DeadlineExceeded", err)
	}
}
