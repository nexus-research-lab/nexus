// INPUT: Room 对话上下文、runtime session 关闭器及调用方关闭策略。
// OUTPUT: 并发关闭共享与成员 runtime session，并区分标签页关闭与删除清理的超时语义。
// POS: Room 服务到 runtime Manager 的会话关闭边界；供标签页关闭与 Room 删除共用。
package room

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
)

type runtimeClosePolicy struct {
	timeout              time.Duration
	allowBackgroundDrain bool
}

var (
	// conversationRuntimeClosePolicy 控制关闭对话标签页时的同步等待窗口：
	// 同步调用确保 Manager 立即立起 Closing 栅栏并在空闲时收干净；超时后
	// Manager.finishSessionCloseWhenDone 会继续在后台完成进程退出。
	conversationRuntimeClosePolicy = runtimeClosePolicy{
		timeout:              500 * time.Millisecond,
		allowBackgroundDrain: true,
	}

	// roomDeletionRuntimeClosePolicy 控制删除 Room/Conversation 时等待旧进程退出的上限，
	// 需覆盖 bridge 两段退出（5s SIGTERM + 5s SIGKILL），避免删文件时与未退出子进程竞态。
	roomDeletionRuntimeClosePolicy = runtimeClosePolicy{
		timeout:              12 * time.Second,
		allowBackgroundDrain: false,
	}
)

// CloseConversationRuntime 关闭指定 conversation 对应的后台 runtime client。
func (s *Service) CloseConversationRuntime(ctx context.Context, roomID string, conversationID string) error {
	contextValue, err := s.GetConversationContext(ctx, conversationID)
	if err != nil {
		return err
	}
	if contextValue.Room.ID != strings.TrimSpace(roomID) {
		return ErrConversationNotFound
	}
	return s.closeConversationRuntimeSessions(
		ctx,
		[]protocol.ConversationContextAggregate{*contextValue},
		true,
		nil,
		conversationRuntimeClosePolicy,
	)
}

func (s *Service) closeConversationRuntimeSessions(
	ctx context.Context,
	contexts []protocol.ConversationContextAggregate,
	closeSharedSession bool,
	agentFilter map[string]struct{},
	policy runtimeClosePolicy,
) error {
	if s.runtime == nil {
		return nil
	}

	sessionKeys := roomRuntimeSessionKeys(contexts, closeSharedSession, agentFilter)
	if len(sessionKeys) == 0 {
		return nil
	}

	errs := make([]error, len(sessionKeys))
	var wg sync.WaitGroup
	for index, sessionKey := range sessionKeys {
		wg.Add(1)
		go func(idx int, key string) {
			defer wg.Done()
			closeCtx, cancel := context.WithTimeout(context.Background(), policy.timeout)
			err := s.runtime.CloseSession(closeCtx, key)
			cancel()
			if err == nil || runtimectx.IsRuntimeTransportClosedError(err) {
				return
			}
			if policy.allowBackgroundDrain && isIgnorableCloseTimeoutError(err) {
				logx.FromContext(ctx).Info(
					"Room 对话运行态关闭仍在后台收尾",
					"session_key", key,
					"timeout_ms", policy.timeout.Milliseconds(),
				)
				return
			}
			errs[idx] = err
		}(index, sessionKey)
	}
	wg.Wait()
	return errors.Join(errs...)
}

// isIgnorableCloseTimeoutError 只在全部错误均为超时或 transport 已关闭时返回 true，
// 防止 errors.Join 中夹带的真实清理失败被超时分支吞掉。
func isIgnorableCloseTimeoutError(err error) bool {
	if err == nil {
		return true
	}
	if joined, ok := err.(interface{ Unwrap() []error }); ok {
		parts := joined.Unwrap()
		if len(parts) == 0 {
			return false
		}
		for _, part := range parts {
			if !isIgnorableCloseTimeoutError(part) {
				return false
			}
		}
		return true
	}
	return errors.Is(err, context.DeadlineExceeded) || runtimectx.IsRuntimeTransportClosedError(err)
}

func roomRuntimeSessionKeys(
	contexts []protocol.ConversationContextAggregate,
	includeSharedSession bool,
	agentFilter map[string]struct{},
) []string {
	keys := make([]string, 0)
	seen := make(map[string]struct{})
	addKey := func(sessionKey string) {
		sessionKey = strings.TrimSpace(sessionKey)
		if sessionKey == "" {
			return
		}
		if _, exists := seen[sessionKey]; exists {
			return
		}
		seen[sessionKey] = struct{}{}
		keys = append(keys, sessionKey)
	}

	for _, contextValue := range contexts {
		if includeSharedSession {
			addKey(protocol.BuildRoomSharedSessionKey(contextValue.Conversation.ID))
		}
		for _, sessionValue := range contextValue.Sessions {
			if len(agentFilter) > 0 {
				if _, ok := agentFilter[sessionValue.AgentID]; !ok {
					continue
				}
			}
			addKey(protocol.BuildRoomAgentSessionKey(
				contextValue.Conversation.ID,
				sessionValue.AgentID,
				contextValue.Room.RoomType,
			))
		}
	}
	return keys
}
