// INPUT: ScheduledTask、目标 DM/Room session、执行 sink 与调度权限上下文。
// OUTPUT: 标记 automation 非交互来源的 runtime 派发、事件观测与 sink 绑定。
// POS: automation 执行计划进入 DM/Room runtime 的可信来源分界。
package automation

import (
	"context"
	"errors"
	"strings"
	"time"

	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	automationexec "github.com/nexus-research-lab/nexus/internal/automation"
	automationdomain "github.com/nexus-research-lab/nexus/internal/automation/types"
	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimepermission "github.com/nexus-research-lab/nexus/internal/runtime/permission"
	dmsvc "github.com/nexus-research-lab/nexus/internal/service/dm"
	roomrealtime "github.com/nexus-research-lab/nexus/internal/service/room/realtime"
	automationstore "github.com/nexus-research-lab/nexus/internal/storage/automation"
)

func roomEventObserverForSink(sink *automationexec.ExecutionSink) roomrealtime.RoomEventObserver {
	if sink == nil {
		return nil
	}
	return func(ctx context.Context, event protocol.EventMessage) {
		_ = sink.SendEvent(ctx, event)
	}
}

func (s *Service) bindSink(sessionKey string, sink *automationexec.ExecutionSink) func() {
	if s.permission == nil {
		return func() {}
	}
	s.permission.BindSession(sessionKey, sink)
	return func() {
		s.permission.UnbindSession(sessionKey, sink)
	}
}

func automationRunContext(
	job automationdomain.ScheduledTask,
	runID string,
	resumeAttempt *permissionResumeAttempt,
) *protocol.AutomationRunContext {
	binding := protocol.AutomationRunContext{
		JobID:                    strings.TrimSpace(job.JobID),
		RunID:                    strings.TrimSpace(runID),
		JobName:                  strings.TrimSpace(job.Name),
		PermissionPolicyRevision: job.PermissionPolicy.Revision,
	}
	if resumeAttempt != nil {
		binding.ResumeToolName = resumeAttempt.toolName
		binding.ResumeResourceScope = resumeAttempt.resourceScope
	}
	if !binding.Valid() {
		return nil
	}
	return &binding
}

func (s *Service) dispatchJobToSession(
	ctx context.Context,
	job automationdomain.ScheduledTask,
	runID string,
	sessionKey string,
	roundID string,
	eventObserver roomrealtime.RoomEventObserver,
	resumeAttempt *permissionResumeAttempt,
) error {
	parsed := protocol.ParseSessionKey(sessionKey)
	jobCtx := contextForJobOwner(ctx, job)
	permissionHandler := s.scheduledTaskPermissionHandler(jobCtx, scheduledPermissionScope{
		Job:           job,
		RunID:         strings.TrimSpace(runID),
		SessionKey:    strings.TrimSpace(sessionKey),
		RoundID:       strings.TrimSpace(roundID),
		ResumeAttempt: resumeAttempt,
	})
	permissionMode := runtimepermission.NormalizeMode(sdkpermission.Mode(
		automationdomain.NormalizePermissionMode(job.PermissionMode),
	))
	runtimeToolPolicy := taskRuntimeToolPolicy(job)
	runContext := automationRunContext(job, runID, resumeAttempt)
	if parsed.Kind == protocol.SessionKeyKindRoom {
		if s.room == nil {
			return errors.New("shared room session automation 暂不支持")
		}
		return s.room.HandleChat(jobCtx, roomrealtime.ChatRequest{
			SessionKey:        sessionKey,
			ConversationID:    parsed.ConversationID,
			Content:           job.Instruction,
			ExecutionOrigin:   "automation",
			TargetAgentIDs:    []string{strings.TrimSpace(job.AgentID)},
			RoundID:           roundID,
			PermissionMode:    permissionMode,
			PermissionHandler: permissionHandler,
			RuntimeToolPolicy: runtimeToolPolicy,
			AutomationRun:     runContext,
			EventObserver:     eventObserver,
		})
	}
	if s.dm == nil {
		return errors.New("automation dm runner is not configured")
	}
	return s.dm.HandleChat(jobCtx, dmsvc.Request{
		SessionKey:        sessionKey,
		AgentID:           textutil.FirstNonEmpty(job.AgentID, parsed.AgentID),
		Content:           job.Instruction,
		ExecutionOrigin:   "automation",
		RoundID:           roundID,
		PermissionMode:    permissionMode,
		PermissionHandler: permissionHandler,
		RuntimeToolPolicy: runtimeToolPolicy,
		AutomationRun:     runContext,
	})
}

func (s *Service) nextRunAfterScheduledTrigger(
	job automationdomain.ScheduledTask,
	triggerKind string,
	scheduledFor time.Time,
) *time.Time {
	schedule := job.Schedule.Normalized()
	if triggerKind == automationdomain.TriggerKindScheduled && schedule.Kind == automationdomain.ScheduleKindEvery && schedule.IntervalSeconds != nil {
		interval := time.Duration(*schedule.IntervalSeconds) * time.Second
		next := scheduledFor.UTC().Add(interval)
		return &next
	}
	base := scheduledFor.UTC().Add(time.Second)
	if triggerKind == automationdomain.TriggerKindMisfire {
		base = s.nowFn().UTC()
	}
	return s.computeJobNext(job, base)
}

func (s *Service) recordSkippedMisfire(
	ctx context.Context,
	job automationdomain.ScheduledTask,
	scheduledFor time.Time,
	now time.Time,
) (*automationdomain.ExecutionResult, error) {
	runID := s.idFactory("run")
	message := "scheduled task missed its execution window; misfire_policy=skip"
	if err := s.repository.InsertRunPending(ctx, automationstore.RunPendingInput{
		RunID:          runID,
		JobID:          job.JobID,
		OwnerUserID:    job.OwnerUserID,
		ScheduledFor:   &scheduledFor,
		TriggerKind:    automationdomain.TriggerKindMisfire,
		DeliveryMode:   job.Delivery.Mode,
		DeliveryTo:     deliveryTargetSummary(job.Delivery),
		DeliveryTarget: cloneDeliveryTargetPointer(job.Delivery),
		Status:         automationdomain.RunStatusSkipped,
	}); err != nil {
		return nil, err
	}
	if err := s.repository.MarkRunFinished(ctx, automationstore.RunFinishInput{
		RunID:        runID,
		Status:       automationdomain.RunStatusSkipped,
		FinishedAt:   now,
		ErrorMessage: &message,
	}); err != nil {
		return nil, err
	}
	s.advanceJobRuntimeAfterMisfire(job.JobID, now)
	return &automationdomain.ExecutionResult{
		JobID:        job.JobID,
		RunID:        &runID,
		Status:       automationdomain.RunStatusSkipped,
		ScheduledFor: cloneTimePointer(&scheduledFor),
		ErrorMessage: &message,
	}, nil
}

func (s *Service) advanceJobRuntimeAfterMisfire(jobID string, now time.Time) {
	s.mu.Lock()
	state := s.jobStates[jobID]
	if state == nil {
		s.mu.Unlock()
		return
	}
	state.LastRunAt = cloneTimePointer(&now)
	state.LastRunStatus = automationdomain.RunStatusSkipped
	state.NextRunAt = s.computeJobNext(state.Job, now)
	runtimeSnapshot := jobRuntimeUpdateFromState(jobID, state)
	s.mu.Unlock()

	s.persistJobRuntime(context.Background(), runtimeSnapshot)
	s.wakeScheduler()
}

func (s *Service) resultForExternallyClaimedJob(
	ctx context.Context,
	job automationdomain.ScheduledTask,
	scheduledFor time.Time,
) (*automationdomain.ExecutionResult, error) {
	current, err := s.repository.GetScheduledTask(
		ctx, strings.TrimSpace(job.OwnerUserID), strings.TrimSpace(job.JobID),
	)
	if err != nil {
		return nil, err
	}
	message := "scheduled task execution was claimed by another scheduler"
	if current != nil {
		s.replaceJobRuntimeState(*current)
		if strings.TrimSpace(current.RunningRunID) != "" {
			runID := strings.TrimSpace(current.RunningRunID)
			return &automationdomain.ExecutionResult{
				JobID:        job.JobID,
				RunID:        &runID,
				Status:       automationdomain.RunStatusRunning,
				ScheduledFor: cloneTimePointer(&scheduledFor),
				ErrorMessage: &message,
			}, nil
		}
		if !current.Enabled {
			disabledMessage := "scheduled task is disabled"
			return &automationdomain.ExecutionResult{
				JobID:        job.JobID,
				Status:       automationdomain.RunStatusSkipped,
				ScheduledFor: cloneTimePointer(&scheduledFor),
				ErrorMessage: &disabledMessage,
			}, nil
		}
	}
	return &automationdomain.ExecutionResult{
		JobID:        job.JobID,
		Status:       automationdomain.RunStatusRunning,
		ScheduledFor: cloneTimePointer(&scheduledFor),
		ErrorMessage: &message,
	}, nil
}

func (s *Service) recordSkippedOverlap(
	ctx context.Context,
	job automationdomain.ScheduledTask,
	triggerKind string,
	scheduledFor time.Time,
	persistRuntime bool,
) (*automationdomain.ExecutionResult, error) {
	runID := s.idFactory("run")
	message := "previous run is still running; overlap_policy=skip"
	finishedAt := s.nowFn()
	runInput := skippedOverlapRunInput(
		job, triggerKind, scheduledFor, runID, finishedAt, manualRunIdentity{},
	)
	if err := s.repository.InsertRunPending(ctx, runInput); err != nil {
		return nil, err
	}
	if triggerKind == automationdomain.TriggerKindScheduled {
		if persistRuntime {
			s.advanceJobRuntimeAfterTrigger(job.JobID, scheduledFor)
		} else {
			s.advanceJobRuntimeAfterExternalClaim(job.JobID, scheduledFor)
		}
	}
	return &automationdomain.ExecutionResult{
		JobID:        job.JobID,
		RunID:        &runID,
		Status:       automationdomain.RunStatusSkipped,
		ScheduledFor: cloneTimePointer(&scheduledFor),
		ErrorMessage: &message,
	}, nil
}

func skippedOverlapRunInput(
	job automationdomain.ScheduledTask,
	triggerKind string,
	scheduledFor time.Time,
	runID string,
	finishedAt time.Time,
	request manualRunIdentity,
) automationstore.RunPendingInput {
	message := "previous run is still running; overlap_policy=skip"
	return automationstore.RunPendingInput{
		RunID: runID, JobID: job.JobID, OwnerUserID: job.OwnerUserID,
		ScheduledFor: &scheduledFor, TriggerKind: triggerKind,
		DeliveryMode: strings.TrimSpace(job.Delivery.Mode), DeliveryTo: deliveryTargetSummary(job.Delivery),
		DeliveryTarget: cloneDeliveryTargetPointer(job.Delivery), Status: automationdomain.RunStatusSkipped,
		DeliveryStatus: automationdomain.DeliveryStatusNotAttempted,
		FinishedAt:     &finishedAt, ErrorMessage: &message,
		PermissionPolicyRevision: job.PermissionPolicy.Revision,
		ClientRequestID:          strings.TrimSpace(request.RequestID), IntentDigest: strings.TrimSpace(request.IntentDigest),
	}
}
