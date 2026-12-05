// INPUT: 当前 Execution snapshot、current Spec/output claims/Acceptance 与 runtime actor 身份。
// OUTPUT: 普通轮的紧凑 <nexus_round> 或受管轮的有界 <nexus_execution_context>（含 subagent/spawn 准入路由）。
// POS: DM、Room、compact recovery 与 Goal continuation 共用的动态执行上下文投影。
package orchestration

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// ExecutionActorRole 表示动态上下文中的执行权限角色。
type ExecutionActorRole string

const (
	ExecutionActorCoordinator ExecutionActorRole = "coordinator"
	ExecutionActorMember      ExecutionActorRole = "member"
	ExecutionActorSubagent    ExecutionActorRole = "subagent"

	executionGraphDigestEdgeLimit = protocol.ExecutionProjectionCollectionLimit * 4
)

// ExecutionContextOptions 提供不能从 snapshot 唯一推导的当前 actor 信息。
type ExecutionContextOptions struct {
	ActorAgentID             string
	Role                     ExecutionActorRole
	ScopeKind                protocol.ExecutionScopeKind
	WorkBound                bool
	ReviewBound              bool
	PlanMode                 bool
	ObserveOnly              bool
	SubagentCommandAuthority *bool
	GoalPromotionReasons     []protocol.GoalActivationReason
	GoalPromotionBlockers    []string
	RuntimeGraph             *protocol.ExecutionRuntimeGraph
	RuntimeGraphRelation     string
	RuntimeGraphUnavailable  bool
	// AwaitingHumanByAttempt 按 root Attempt ID 记录仍在等待用户响应的人工交互；
	// 只由宿主 pending 集合派生，不持久化，也不改变任何 Attempt 状态。
	AwaitingHumanByAttempt map[string][]PendingHumanInteraction
}

// xmlAttr 与 xmlWriter 把确定性 XML 拼装收口到统一出口，确保所有标签与属性转义一致。
type xmlAttr struct {
	key string
	val string
	raw bool
}

func xa(key, val string) xmlAttr { return xmlAttr{key: key, val: val} }
func xai(key string, val int64) xmlAttr {
	return xmlAttr{key: key, val: strconv.FormatInt(val, 10), raw: true}
}
func xab(key string, val bool) xmlAttr {
	return xmlAttr{key: key, val: strconv.FormatBool(val), raw: true}
}
func xaIf(cond bool, key, val string) xmlAttr {
	if !cond {
		return xmlAttr{}
	}
	return xa(key, val)
}
func xaiIf(cond bool, key string, val int64) xmlAttr {
	if !cond {
		return xmlAttr{}
	}
	return xai(key, val)
}
func xabIf(cond bool, key string, val bool) xmlAttr {
	if !cond {
		return xmlAttr{}
	}
	return xab(key, val)
}

type xmlWriter struct {
	sb *strings.Builder
}

func (w xmlWriter) writeTag(newline bool, indent int, tag string, selfClose bool, attrs ...xmlAttr) {
	if newline {
		w.sb.WriteByte('\n')
		for range indent {
			w.sb.WriteByte(' ')
		}
	}
	w.sb.WriteByte('<')
	w.sb.WriteString(tag)
	for _, a := range attrs {
		if a.key == "" {
			continue
		}
		w.sb.WriteByte(' ')
		w.sb.WriteString(a.key)
		w.sb.WriteString(`="`)
		if a.raw {
			w.sb.WriteString(a.val)
		} else {
			w.sb.WriteString(xmlValue(a.val))
		}
		w.sb.WriteByte('"')
	}
	if selfClose {
		w.sb.WriteString(" />")
	} else {
		w.sb.WriteByte('>')
	}
}

func (w xmlWriter) rootOpen(tag string, attrs ...xmlAttr)  { w.writeTag(false, 0, tag, false, attrs...) }
func (w xmlWriter) rootEmpty(tag string, attrs ...xmlAttr) { w.writeTag(false, 0, tag, true, attrs...) }
func (w xmlWriter) open(indent int, tag string, attrs ...xmlAttr) {
	w.writeTag(true, indent, tag, false, attrs...)
}
func (w xmlWriter) empty(indent int, tag string, attrs ...xmlAttr) {
	w.writeTag(true, indent, tag, true, attrs...)
}
func (w xmlWriter) close(indent int, tag string) {
	w.sb.WriteByte('\n')
	for range indent {
		w.sb.WriteByte(' ')
	}
	w.sb.WriteString("</")
	w.sb.WriteString(tag)
	w.sb.WriteByte('>')
}

func (w xmlWriter) text(indent int, tag, val string, attrs ...xmlAttr) {
	w.writeTag(true, indent, tag, false, attrs...)
	w.sb.WriteString(xmlValue(val))
	w.sb.WriteString("</")
	w.sb.WriteString(tag)
	w.sb.WriteByte('>')
}

func (w xmlWriter) block(indent int, tag string, attrs []xmlAttr, body func()) {
	w.open(indent, tag, attrs...)
	body()
	w.close(indent, tag)
}

func (w xmlWriter) boundedBlock(indent int, tag string, total, limit int, body func()) {
	truncated := total > limit
	w.open(indent, tag, xabIf(truncated, "truncated", true), xaiIf(truncated, "total", int64(total)))
	body()
	w.close(indent, tag)
}

func (w xmlWriter) stringListWithTotal(indent int, container, item string, values []string, total int) {
	w.boundedBlock(indent, container, total, protocol.ExecutionProjectionCollectionLimit, func() {
		for _, value := range projectionStrings(values) {
			w.text(indent+2, item, value)
		}
	})
}

func (w xmlWriter) stringList(indent int, container, item string, values []string) {
	w.stringListWithTotal(indent, container, item, values, len(values))
}

func (w xmlWriter) sortedUniqueStringList(indent int, container, item string, values []string) {
	w.stringListWithTotal(indent, container, item, sortedUniqueValues(values), len(values))
}

// RenderUnmanagedExecutionContext 投影没有权威 WorkGraph 的普通轮状态。
func RenderUnmanagedExecutionContext(options ExecutionContextOptions) string {
	role := options.Role
	if role != ExecutionActorCoordinator && role != ExecutionActorMember && role != ExecutionActorSubagent {
		if options.ScopeKind == protocol.ExecutionScopeDM {
			role = ExecutionActorCoordinator
		} else {
			role = ExecutionActorMember
		}
	}
	return renderRoundContext(executionContextLane(role, options), role, "", options.PlanMode)
}

// RenderConversationExecutionContext 明确当前 Room round 只属于对话平面。
// Room 中可以同时存在后台 Execution，但没有 trusted binding 的参与者不能
// 因看到聊天内容或裸 @ 而获得 Work Item、Submission 或 Acceptance 权限。
func RenderConversationExecutionContext(snapshot *protocol.ExecutionSnapshot, options ExecutionContextOptions) string {
	if snapshot == nil || strings.TrimSpace(snapshot.Execution.ID) == "" {
		return RenderUnmanagedExecutionContext(options)
	}
	role := ExecutionActorMember
	if options.Role == ExecutionActorCoordinator {
		role = ExecutionActorCoordinator
	}
	return renderRoundContext("conversation", role, "background", options.PlanMode)
}

func renderRoundContext(lane string, role ExecutionActorRole, execution string, planOnly bool) string {
	var output strings.Builder
	w := xmlWriter{sb: &output}
	w.rootEmpty("nexus_round",
		xa("lane", lane),
		xa("role", string(role)),
		xaIf(execution != "", "execution", execution),
		xabIf(planOnly, "plan_only", true),
	)
	return output.String()
}

// RenderExecutionContext 生成模型恢复和决策所需的有界权威状态。
func RenderExecutionContext(snapshot *protocol.ExecutionSnapshot, options ExecutionContextOptions) string {
	if snapshot == nil || strings.TrimSpace(snapshot.Execution.ID) == "" {
		return ""
	}
	view := newExecutionContextView(snapshot)
	role := normalizeExecutionActorRole(snapshot.Execution, options)

	var output strings.Builder
	w := xmlWriter{sb: &output}
	w.rootOpen("nexus_execution_context", xai("execution_version", snapshot.Execution.Version))
	w.empty(2, "scope", xa("type", string(snapshot.Execution.ScopeKind)), xa("session_key", snapshot.Execution.SessionKey))
	w.empty(2, "actor", xa("agent_id", options.ActorAgentID), xa("role", string(role)))
	w.empty(2, "lane", xa("type", executionContextLane(role, options)))
	renderDispatchPolicies(&output, snapshot)
	renderWorkCheckpoints(&output, snapshot)
	w.empty(2, "mode", xab("plan_only", options.PlanMode))
	if strings.TrimSpace(snapshot.Execution.GoalID) != "" {
		w.empty(2, "goal", xa("id", snapshot.Execution.GoalID), xai("objective_revision", snapshot.Execution.GoalObjectiveRevision))
	}
	execAttrs := []xmlAttr{xa("id", snapshot.Execution.ID), xa("status", string(snapshot.Execution.Status))}
	if snapshot.Plan != nil {
		execAttrs = append(execAttrs, xa("plan_id", snapshot.Plan.ID), xai("plan_revision", int64(snapshot.Plan.Revision)))
	}
	w.block(2, "execution", execAttrs, func() {
		w.text(4, "objective", snapshot.Execution.Objective)
		w.stringListWithTotal(4, "completion_criteria", "criterion",
			normalizeNonEmptyValues(snapshot.Execution.CompletionCriteria), len(snapshot.Execution.CompletionCriteria))
	})

	renderExecutionGraphDigest(w, snapshot, role, options.ActorAgentID, options.ObserveOnly)
	renderRuntimeGraphFacts(w, options)
	subagentEligible := false
	if !options.ObserveOnly {
		renderAssignedWork(w, view, options.ActorAgentID)
		renderActiveAssignments(w, view, role, options.AwaitingHumanByAttempt)
		renderReadyWork(w, view, role)
		renderPendingReviews(w, view, role, options.ActorAgentID)
		renderResumableWork(w, view, role, options.ActorAgentID)
		renderPlanRevisionBoundary(w, view, role, options)
		renderExecutionTransitionBoundary(w, snapshot, role, options)
		renderGoalPromotionBoundary(w, snapshot, options)
		subagentEligible = renderSubagentAdmissionBoundary(w, snapshot, options)
	} else {
		w.text(2, "boundary",
			"shared Room WorkGraph observation only; this view grants no assignment, review, submission, plan mutation, or coordination capability")
	}
	renderActionBoundary(w, view, role, options, subagentEligible)
	blockers := slices.Clone(snapshot.CompletionBlockers)
	slices.Sort(blockers)
	w.stringList(2, "completion_blockers", "blocker", blockers)
	w.close(0, "nexus_execution_context")
	return output.String()
}

type executionGraphDigestEdge struct {
	from string
	to   string
	kind protocol.WorkDependencyKind
}

// renderExecutionGraphDigest 给模型一个从权威 WorkGraph 派生的确定性拓扑摘要。
// 它不是写入协议：模型仍只能通过 typed Execution tools 修改状态，UI Mermaid
// 等可视化也必须从同一 snapshot 单向派生。
func renderExecutionGraphDigest(
	w xmlWriter,
	snapshot *protocol.ExecutionSnapshot,
	role ExecutionActorRole,
	actorAgentID string,
	observeOnly bool,
) {
	projected := ProjectExecutionView(snapshot)
	if projected == nil || projected.Plan == nil || len(projected.WorkItems) == 0 {
		return
	}
	itemsByID := make(map[string]protocol.ExecutionWorkItemView, len(projected.WorkItems))
	included := make(map[string]bool, len(projected.WorkItems))
	for _, item := range projected.WorkItems {
		itemsByID[item.ID] = item
		if role == ExecutionActorCoordinator || observeOnly || executionGraphItemBelongsToActor(item, actorAgentID) {
			included[item.ID] = true
		}
	}
	scope := "full"
	if role != ExecutionActorCoordinator && !observeOnly {
		scope = "actor_slice"
		for changed := true; changed; {
			changed = false
			for workItemID := range included {
				for _, dependencyID := range itemsByID[workItemID].DependencyIDs {
					if !included[dependencyID] {
						included[dependencyID] = true
						changed = true
					}
				}
			}
		}
	}
	if len(included) == 0 {
		return
	}

	w.block(2, "graph_digest", []xmlAttr{
		xa("notation", "nexus-dag-v1"), xa("scope", scope), xai("plan_revision", int64(projected.Plan.Revision)),
	}, func() {
		logicalKeys := make(map[string]string, len(included))
		w.block(4, "nodes", nil, func() {
			for _, item := range projected.WorkItems {
				if !included[item.ID] {
					continue
				}
				logicalKeys[item.ID] = item.LogicalKey
				showOwner := item.OwnerAgentID != "" && (role == ExecutionActorCoordinator || item.OwnerAgentID == actorAgentID)
				w.empty(6, "node",
					xa("key", item.LogicalKey),
					xa("subject", item.Subject),
					xa("kind", string(item.Kind)),
					xa("status", string(item.Status)),
					xabIf(item.Required, "required", true),
					xabIf(item.Terminal, "terminal", true),
					xaIf(showOwner, "owner_agent_id", item.OwnerAgentID),
					xabIf(executionGraphItemBelongsToActor(item, actorAgentID), "current_actor", true),
				)
			}
		})

		edges := make([]executionGraphDigestEdge, 0, len(snapshot.Dependencies))
		for _, dependency := range snapshot.Dependencies {
			if dependency.PlanID != projected.Plan.ID || !included[dependency.WorkItemID] || !included[dependency.DependsOnWorkItemID] {
				continue
			}
			from, to := logicalKeys[dependency.DependsOnWorkItemID], logicalKeys[dependency.WorkItemID]
			if from == "" || to == "" {
				continue
			}
			edges = append(edges, executionGraphDigestEdge{from: from, to: to, kind: dependency.Kind})
		}
		slices.SortFunc(edges, func(left, right executionGraphDigestEdge) int {
			if order := strings.Compare(left.from, right.from); order != 0 {
				return order
			}
			if order := strings.Compare(left.to, right.to); order != 0 {
				return order
			}
			return strings.Compare(string(left.kind), string(right.kind))
		})
		w.boundedBlock(4, "edges", len(edges), executionGraphDigestEdgeLimit, func() {
			for _, edge := range edges[:min(len(edges), executionGraphDigestEdgeLimit)] {
				w.empty(6, "edge", xa("from", edge.from), xa("to", edge.to), xa("kind", string(edge.kind)))
			}
		})
	})
}

func executionGraphItemBelongsToActor(item protocol.ExecutionWorkItemView, actorAgentID string) bool {
	if actorAgentID == "" {
		return false
	}
	if item.OwnerAgentID == actorAgentID {
		return true
	}
	for _, attempt := range item.Attempts {
		if attempt.ExecutorAgentID == actorAgentID || attempt.ParentAgentID == actorAgentID {
			return true
		}
	}
	return false
}

type executionContextView struct {
	snapshot             *protocol.ExecutionSnapshot
	workItems            map[string]protocol.WorkItem
	states               map[string]protocol.WorkItemState
	specs                map[string]protocol.WorkItemSpec
	planItems            map[string]protocol.ExecutionPlanItem
	dependencies         map[string][]protocol.ExecutionPlanDependency
	outputClaims         map[string][]protocol.ExecutionPlanOutputClaim
	assignments          map[string]protocol.WorkAssignment
	currentAssignments   map[string]protocol.WorkAssignment
	runningAttempts      map[string]protocol.WorkAttempt
	latestChildResults   map[string]protocol.WorkAttempt
	submissions          map[string]protocol.WorkSubmission
	submissionsByID      map[string]protocol.WorkSubmission
	acceptances          map[string]protocol.WorkAcceptance
	acceptedWorkItemSpec map[string]bool
	ready                map[string]bool
}

type resolvedDependencyProjection struct {
	dependency protocol.ExecutionPlanDependency
	workItem   protocol.WorkItem
	planItem   protocol.ExecutionPlanItem
	status     string
	blockers   []string
	submission *protocol.WorkSubmission
	acceptance *protocol.WorkAcceptance
}

func newExecutionContextView(snapshot *protocol.ExecutionSnapshot) executionContextView {
	view := executionContextView{
		snapshot:             snapshot,
		workItems:            make(map[string]protocol.WorkItem),
		states:               make(map[string]protocol.WorkItemState),
		specs:                make(map[string]protocol.WorkItemSpec),
		planItems:            make(map[string]protocol.ExecutionPlanItem),
		dependencies:         make(map[string][]protocol.ExecutionPlanDependency),
		outputClaims:         make(map[string][]protocol.ExecutionPlanOutputClaim),
		assignments:          make(map[string]protocol.WorkAssignment),
		currentAssignments:   make(map[string]protocol.WorkAssignment),
		runningAttempts:      make(map[string]protocol.WorkAttempt),
		latestChildResults:   make(map[string]protocol.WorkAttempt),
		submissions:          make(map[string]protocol.WorkSubmission),
		submissionsByID:      make(map[string]protocol.WorkSubmission),
		acceptances:          make(map[string]protocol.WorkAcceptance),
		acceptedWorkItemSpec: make(map[string]bool),
		ready:                make(map[string]bool),
	}
	for _, item := range snapshot.WorkItems {
		view.workItems[item.ID] = item
	}
	for _, state := range snapshot.WorkItemStates {
		view.states[state.WorkItemID] = state
	}
	for _, spec := range snapshot.WorkItemSpecs {
		view.specs[spec.ID] = spec
	}
	for _, item := range snapshot.PlanItems {
		if snapshot.Plan == nil || item.PlanID == snapshot.Plan.ID {
			view.planItems[item.WorkItemID] = item
		}
	}
	for _, dependency := range snapshot.Dependencies {
		if snapshot.Plan == nil || dependency.PlanID == snapshot.Plan.ID {
			view.dependencies[dependency.WorkItemID] = append(view.dependencies[dependency.WorkItemID], dependency)
		}
	}
	for _, claim := range snapshot.OutputClaims {
		if snapshot.Plan == nil || claim.PlanID == snapshot.Plan.ID {
			view.outputClaims[claim.WorkItemID] = append(view.outputClaims[claim.WorkItemID], claim)
		}
	}
	for _, assignment := range snapshot.Assignments {
		view.assignments[assignment.ID] = assignment
		if assignment.Status == protocol.WorkAssignmentStatusAssigned || assignment.Status == protocol.WorkAssignmentStatusActive {
			view.currentAssignments[assignment.WorkItemID] = assignment
		}
	}
	for _, attempt := range snapshot.Attempts {
		if attempt.Status == protocol.WorkAttemptStatusPending || attempt.Status == protocol.WorkAttemptStatusRunning {
			if strings.TrimSpace(attempt.ParentAttemptID) == "" {
				view.runningAttempts[attempt.AssignmentID] = attempt
			}
			continue
		}
		if attempt.ExecutorKind != protocol.AttemptExecutorSubagent {
			continue
		}
		current, exists := view.latestChildResults[attempt.AssignmentID]
		if !exists || current.CreatedAt.Before(attempt.CreatedAt) || (current.CreatedAt.Equal(attempt.CreatedAt) && current.ID < attempt.ID) {
			view.latestChildResults[attempt.AssignmentID] = attempt
		}
	}
	for _, submission := range snapshot.Submissions {
		view.submissionsByID[submission.ID] = submission
		if current, ok := view.submissions[submission.WorkItemID]; !ok || submission.Sequence > current.Sequence {
			view.submissions[submission.WorkItemID] = submission
		}
	}
	for _, acceptance := range snapshot.Acceptances {
		view.acceptances[acceptance.SubmissionID] = acceptance
		if acceptance.Decision == protocol.WorkAcceptanceAccepted {
			view.acceptedWorkItemSpec[workSpecKey(acceptance.WorkItemID, acceptance.SpecID)] = true
		}
	}
	for workItemID, item := range view.planItems {
		view.ready[workItemID] = view.isReady(item)
	}
	return view
}

func (view executionContextView) isReady(item protocol.ExecutionPlanItem) bool {
	state, ok := view.states[item.WorkItemID]
	if !ok || state.CurrentSpecID != item.SpecID || state.Status != protocol.WorkItemStatusOpen {
		return false
	}
	work, workExists := view.workItems[item.WorkItemID]
	spec, specExists := view.specs[item.SpecID]
	if !workExists || !specExists ||
		work.ExecutionID != view.snapshot.Execution.ID ||
		spec.WorkItemID != item.WorkItemID ||
		spec.ExecutionID != view.snapshot.Execution.ID {
		return false
	}
	if view.acceptedWorkItemSpec[workSpecKey(item.WorkItemID, item.SpecID)] {
		return false
	}
	if _, assigned := view.currentAssignments[item.WorkItemID]; assigned {
		return false
	}
	for _, dependency := range view.dependencies[item.WorkItemID] {
		if dependency.Kind == protocol.WorkDependencySoft {
			continue
		}
		upstream, exists := view.planItems[dependency.DependsOnWorkItemID]
		if !exists || !view.acceptedWorkItemSpec[workSpecKey(upstream.WorkItemID, upstream.SpecID)] {
			return false
		}
	}
	return true
}

// renderWorkItemSpecDetails 输出所有工作项节点共享的 spec、输出范围与依赖解析段。
func renderWorkItemSpecDetails(w xmlWriter, view executionContextView, workItemID string, spec protocol.WorkItemSpec) {
	w.text(6, "subject", spec.Subject)
	w.text(6, "objective", spec.Objective)
	w.text(6, "deliverable", spec.Deliverable)
	w.stringList(6, "acceptance_criteria", "criterion", spec.AcceptanceCriteria)
	w.sortedUniqueStringList(6, "input_refs", "ref", spec.InputRefs)
	scopes := view.outputScopes(workItemID, spec.ID)
	w.boundedBlock(6, "output_scopes", len(scopes), protocol.ExecutionProjectionCollectionLimit, func() {
		for _, scope := range scopes[:min(len(scopes), protocol.ExecutionProjectionCollectionLimit)] {
			w.text(8, "scope", scope.Scope, xa("mode", string(scope.Mode)))
		}
	})
	deps := view.dependencies[workItemID]
	depIDs := make([]string, 0, len(deps))
	for _, d := range deps {
		depIDs = append(depIDs, d.DependsOnWorkItemID)
	}
	slices.Sort(depIDs)
	w.stringList(6, "depends_on", "work_item_id", depIDs)
	renderResolvedDependencies(w, view, workItemID)
}

func renderAssignedWork(w xmlWriter, view executionContextView, actorAgentID string) {
	assignments := make([]protocol.WorkAssignment, 0)
	for _, assignment := range view.currentAssignments {
		if assignment.OwnerAgentID == strings.TrimSpace(actorAgentID) {
			assignments = append(assignments, assignment)
		}
	}
	slices.SortFunc(assignments, func(left, right protocol.WorkAssignment) int {
		return strings.Compare(left.WorkItemID, right.WorkItemID)
	})
	w.block(2, "assigned_work", nil, func() {
		for _, assignment := range assignments {
			item := view.workItems[assignment.WorkItemID]
			spec := view.specs[assignment.SpecID]
			attempt, hasAttempt := view.runningAttempts[assignment.ID]
			attrs := []xmlAttr{
				xa("id", assignment.WorkItemID),
				xa("logical_key", item.LogicalKey),
				xa("spec_id", assignment.SpecID),
				xa("assignment_id", assignment.ID),
				xa("kind", string(item.Kind)),
				xa("status", view.deliveryStatus(assignment.WorkItemID)),
				xaIf(hasAttempt, "attempt_id", attempt.ID),
				xaIf(hasAttempt && strings.TrimSpace(attempt.DispatchID) != "", "dispatch_id", attempt.DispatchID),
			}
			w.block(4, "item", attrs, func() {
				renderWorkItemSpecDetails(w, view, assignment.WorkItemID, spec)
				renderResumeContext(w, view.states[assignment.WorkItemID], 6)
				renderWorkBlock(w, view.states[assignment.WorkItemID], 6)
				renderLatestSubagentResult(w, view, assignment.ID, 6)
			})
		}
	})
}

func (view executionContextView) deliveryStatus(workItemID string) string {
	item, exists := view.planItems[workItemID]
	if !exists {
		return "stale_plan"
	}
	if view.acceptedWorkItemSpec[workSpecKey(workItemID, item.SpecID)] {
		return "accepted"
	}
	if state, ok := view.states[workItemID]; ok &&
		state.CurrentSpecID == item.SpecID &&
		state.Status == protocol.WorkItemStatusWaitingInput {
		return string(protocol.WorkItemStatusWaitingInput)
	}
	if submission, ok := view.submissions[workItemID]; ok {
		if acceptance, reviewed := view.acceptances[submission.ID]; reviewed {
			return string(acceptance.Decision)
		}
		return "submitted"
	}
	assignment, assigned := view.currentAssignments[workItemID]
	if !assigned {
		if view.ready[workItemID] {
			return "ready"
		}
		return "blocked"
	}
	if attempt, running := view.runningAttempts[assignment.ID]; running {
		return string(attempt.Status)
	}
	return string(assignment.Status)
}

func renderActiveAssignments(
	w xmlWriter,
	view executionContextView,
	role ExecutionActorRole,
	awaitingHuman map[string][]PendingHumanInteraction,
) {
	w.block(2, "active_assignments", nil, func() {
		if role != ExecutionActorCoordinator {
			return
		}
		workItemIDs := make([]string, 0, len(view.currentAssignments))
		for workItemID := range view.currentAssignments {
			workItemIDs = append(workItemIDs, workItemID)
		}
		slices.Sort(workItemIDs)
		for _, workItemID := range workItemIDs {
			assignment := view.currentAssignments[workItemID]
			item := view.workItems[workItemID]
			spec := view.specs[assignment.SpecID]
			pendingSubmission := view.unreviewedSubmissionForSpec(workItemID, assignment.SpecID)
			attempt, hasAttempt := view.runningAttempts[assignment.ID]
			var waiting []PendingHumanInteraction
			if hasAttempt {
				waiting = awaitingHuman[attempt.ID]
			}
			attrs := []xmlAttr{
				xa("id", workItemID),
				xa("logical_key", item.LogicalKey),
				xa("spec_id", assignment.SpecID),
				xa("assignment_id", assignment.ID),
				xa("owner_agent_id", assignment.OwnerAgentID),
				xa("kind", string(item.Kind)),
				xa("status", view.deliveryStatus(workItemID)),
				xab("responsibility_mutation_allowed", pendingSubmission == nil),
				xaIf(pendingSubmission != nil, "pending_submission_id", func() string {
					if pendingSubmission != nil {
						return pendingSubmission.ID
					}
					return ""
				}()),
				xaIf(hasAttempt, "attempt_id", attempt.ID),
				xaIf(hasAttempt && strings.TrimSpace(attempt.DispatchID) != "", "dispatch_id", attempt.DispatchID),
				xaIf(len(waiting) > 0, "awaiting_human", string(awaitingHumanKind(waiting))),
			}
			w.block(4, "item", attrs, func() {
				renderAwaitingHuman(w.sb, waiting, 6)
				renderWorkItemSpecDetails(w, view, workItemID, spec)
				renderResumeContext(w, view.states[workItemID], 6)
				renderWorkBlock(w, view.states[workItemID], 6)
				renderLatestSubagentResult(w, view, assignment.ID, 6)
			})
		}
	})
}

// renderAwaitingHuman 告诉 coordinator 负责人正阻塞在用户响应上：沉默与队列积压不是失活证据。
func renderAwaitingHuman(output *strings.Builder, interactions []PendingHumanInteraction, indent int) {
	if len(interactions) == 0 {
		return
	}
	w := xmlWriter{sb: output}
	w.block(indent, "awaiting_human", []xmlAttr{xai("count", int64(len(interactions)))}, func() {
		for _, interaction := range interactions {
			since := ""
			if !interaction.CreatedAt.IsZero() {
				since = interaction.CreatedAt.UTC().Format(time.RFC3339)
			}
			w.empty(indent+2, "interaction",
				xa("kind", string(interaction.Kind())),
				xa("tool", interaction.ToolName),
				xa("request_id", interaction.RequestID),
				xaIf(interaction.AgentRoundID != "", "agent_round_id", interaction.AgentRoundID),
				xaIf(since != "", "since", since),
			)
		}
		w.text(indent+2, "guidance",
			"The owner runtime is blocked waiting for the user. Missing file output, idle time and unconsumed wake messages are expected while it waits; they are not evidence of a dead runtime. Do not take_over_work, reassign, or resend wakes for this Attempt until the user responds or explicitly asks to change the owner.")
	})
}

func renderLatestSubagentResult(w xmlWriter, view executionContextView, assignmentID string, indent int) {
	attempt, exists := view.latestChildResults[assignmentID]
	if !exists {
		return
	}
	transcriptRef := strings.TrimSpace(stringMetadata(attempt.Metadata, "agent_transcript_path"))
	hasLastMessage, _ := attempt.Metadata["has_last_assistant_message"].(bool)
	w.block(indent, "subagent_result", []xmlAttr{
		xa("attempt_id", attempt.ID),
		xa("parent_attempt_id", attempt.ParentAttemptID),
		xa("status", string(attempt.Status)),
		xaIf(transcriptRef != "", "transcript_ref", transcriptRef),
		xab("has_last_assistant_message", hasLastMessage),
	}, func() {
		w.text(indent+2, "failure_reason", attempt.FailureReason)
	})
}

func renderReadyWork(w xmlWriter, view executionContextView, role ExecutionActorRole) {
	w.block(2, "ready_work", nil, func() {
		if role != ExecutionActorCoordinator {
			return
		}
		ids := make([]string, 0, len(view.ready))
		for workItemID, ready := range view.ready {
			if ready {
				ids = append(ids, workItemID)
			}
		}
		slices.Sort(ids)
		for _, workItemID := range ids {
			item := view.workItems[workItemID]
			spec := view.specs[view.planItems[workItemID].SpecID]
			w.block(4, "item", []xmlAttr{
				xa("id", workItemID), xa("logical_key", item.LogicalKey), xa("spec_id", spec.ID), xa("kind", string(item.Kind)),
			}, func() {
				renderWorkItemSpecDetails(w, view, workItemID, spec)
				renderLatestReviewForReadyWork(w, view, workItemID, spec.ID)
				renderResumeContext(w, view.states[workItemID], 6)
			})
		}
	})
}

func renderPendingReviews(w xmlWriter, view executionContextView, role ExecutionActorRole, actorAgentID string) {
	w.block(2, "pending_reviews", nil, func() {
		if role == ExecutionActorSubagent {
			return
		}
		for _, workItemID := range view.pendingReviewWorkItemIDs(actorAgentID) {
			submission := view.submissions[workItemID]
			item := view.workItems[workItemID]
			spec := view.specs[submission.SpecID]
			w.block(4, "submission", []xmlAttr{
				xa("id", submission.ID),
				xa("work_item_id", workItemID),
				xa("logical_key", item.LogicalKey),
				xa("spec_id", submission.SpecID),
				xa("submitter_agent_id", submission.SubmitterAgentID),
			}, func() {
				renderWorkItemSpecDetails(w, view, workItemID, spec)
				w.text(6, "result_summary", submission.ResultSummary)
				w.stringList(6, "result_refs", "ref", submission.ResultRefs)
				w.stringList(6, "evidence", "item", submission.Evidence)
			})
		}
	})
}

func renderResumableWork(w xmlWriter, view executionContextView, role ExecutionActorRole, actorAgentID string) {
	w.block(2, "resumable_work", nil, func() {
		for _, workItemID := range view.resumableWorkItemIDs(role, actorAgentID) {
			item := view.workItems[workItemID]
			state := view.states[workItemID]
			assignment := latestAssignmentForCurrentSpec(view.snapshot, workItemID, state.CurrentSpecID)
			attrs := []xmlAttr{xa("id", workItemID), xa("logical_key", item.LogicalKey), xa("spec_id", state.CurrentSpecID)}
			if assignment != nil {
				attrs = append(attrs,
					xa("assignment_id", assignment.ID),
					xa("owner_agent_id", assignment.OwnerAgentID),
					xa("assignment_status", string(assignment.Status)),
				)
			}
			w.block(4, "item", attrs, func() { renderWorkBlock(w, state, 6) })
		}
	})
}

func (view executionContextView) resumableWorkItemIDs(role ExecutionActorRole, actorAgentID string) []string {
	if role == ExecutionActorSubagent {
		return nil
	}
	actorAgentID = strings.TrimSpace(actorAgentID)
	workItemIDs := make([]string, 0)
	for workItemID, item := range view.planItems {
		state, exists := view.states[workItemID]
		if !exists || state.CurrentSpecID != item.SpecID || state.Status != protocol.WorkItemStatusWaitingInput {
			continue
		}
		if role != ExecutionActorCoordinator {
			assignment := latestAssignmentForCurrentSpec(view.snapshot, workItemID, item.SpecID)
			if assignment == nil || assignment.OwnerAgentID != actorAgentID {
				continue
			}
		}
		workItemIDs = append(workItemIDs, workItemID)
	}
	slices.Sort(workItemIDs)
	return workItemIDs
}

func renderPlanRevisionBoundary(w xmlWriter, view executionContextView, role ExecutionActorRole, options ExecutionContextOptions) {
	if role != ExecutionActorCoordinator {
		return
	}
	hasCurrentAssignment := len(view.currentAssignments) > 0
	available := options.PlanMode || !view.hasUnreviewedSubmission()
	w.block(2, "plan_revision", []xmlAttr{xab("available", available), xab("guarded", hasCurrentAssignment)}, func() {
		if hasCurrentAssignment {
			w.text(4, "rule",
				"replacing a different active Plan requires supersede_active_work=true and a non-empty revision_reason; the replacement atomically releases current Assignments and interrupts their live execution chains")
		}
		if !available {
			w.text(4, "blocker", "review every unreviewed Submission before replacing the active Plan")
		}
	})
}

func renderGoalPromotionBoundary(w xmlWriter, snapshot *protocol.ExecutionSnapshot, options ExecutionContextOptions) {
	reasons := slices.Clone(options.GoalPromotionReasons)
	slices.Sort(reasons)
	blockers := slices.Clone(options.GoalPromotionBlockers)
	slices.Sort(blockers)
	eligible := snapshot != nil && snapshot.Execution.Status.Current() &&
		strings.TrimSpace(snapshot.Execution.GoalID) == "" && len(blockers) == 0 && !options.PlanMode
	w.block(2, "goal_promotion", []xmlAttr{xab("eligible", eligible)}, func() {
		for _, reason := range reasons {
			w.text(4, "activation_reason", string(reason))
		}
		for _, blocker := range blockers {
			w.text(4, "blocker", blocker)
		}
	})
}

func renderExecutionTransitionBoundary(w xmlWriter, snapshot *protocol.ExecutionSnapshot, role ExecutionActorRole, options ExecutionContextOptions) {
	current := snapshot != nil && snapshot.Execution.Status.Current()
	transient := snapshot != nil && strings.TrimSpace(snapshot.Execution.GoalID) == ""
	coordinator := role == ExecutionActorCoordinator
	allowed := current && transient && coordinator
	reasonCode := ""
	switch {
	case !current:
		reasonCode = string(ErrorCodeExecutionTerminal)
	case !transient:
		reasonCode = string(ErrorCodeGoalRetargetRequired)
	case !coordinator:
		reasonCode = string(ErrorCodeWrongOwner)
	}
	w.block(2, "execution_transition", []xmlAttr{
		xab("replace_current_allowed", allowed),
		xab("abandon_allowed", allowed),
		xab("validation_only", options.PlanMode),
		xaIf(reasonCode != "", "reason_code", reasonCode),
	}, func() {
		w.text(4, "rule",
			"same objective uses a replan document; a different transient objective uses a replace document with a complete successor boundary; prepare_plan_execution seals either document and plan_execution commits only its proposal id+digest; stopping without a successor uses abandon_execution")
	})
}

func renderSubagentAdmissionBoundary(w xmlWriter, snapshot *protocol.ExecutionSnapshot, options ExecutionContextOptions) bool {
	candidateCount := len(subagentLaunchCandidates(snapshot, options.ActorAgentID))
	var (
		assignment *protocol.WorkAssignment
		parent     *protocol.WorkAttempt
		resolveErr error
	)
	if options.PlanMode {
		resolveErr = planModeError()
	} else {
		assignment, parent, resolveErr = resolveSubagentLaunchCandidate(snapshot, options.ActorAgentID)
	}
	eligible := !options.PlanMode && (options.SubagentCommandAuthority == nil || *options.SubagentCommandAuthority)
	baseAttrs := []xmlAttr{
		xab("eligible", eligible),
		xa("command_domain", "subagent"),
		xa("operation", "spawn"),
		xai("candidate_assignment_count", int64(candidateCount)),
	}
	if resolveErr == nil && eligible {
		w.empty(2, "subagent_admission", append(baseAttrs,
			xa("binding_mode", "managed"),
			xa("assignment_id", assignment.ID),
			xa("work_item_id", assignment.WorkItemID),
			xa("parent_attempt_id", parent.ID),
		)...)
		return true
	}
	reasonCode := ErrorCodeInvalidInput
	reasonMessage := "subagent admission state is unavailable"
	var domainErr *DomainError
	if errors.As(resolveErr, &domainErr) {
		reasonCode = domainErr.Code
		reasonMessage = domainErr.Message
	}
	if eligible {
		w.block(2, "subagent_admission", append(baseAttrs,
			xa("binding_mode", "runtime_only"),
			xa("managed_binding_reason", string(reasonCode)),
		), func() {
			w.text(4, "note", "subagent delegation is admissible, but this run is runtime observation only and does not claim managed Work Item evidence: "+reasonMessage)
		})
	} else {
		w.block(2, "subagent_admission", append(baseAttrs, xa("reason_code", string(reasonCode))), func() {
			w.text(4, "reason", reasonMessage)
		})
	}
	return eligible
}

// baseExecutionMutationActions 是不可变更态下默认禁止的一组 WorkGraph 写动作。
var baseExecutionMutationActions = []string{
	"prepare_plan_execution", "plan_execution", "abandon_execution",
	"assign_work", "assign_work_batch", "configure_dispatch", "record_checkpoint",
	"submit_work", "review_work", "block_work", "resume_work",
	"take_over_work", "audit_execution_alignment", "promote_execution_to_goal",
}

func renderActionBoundary(
	w xmlWriter,
	view executionContextView,
	role ExecutionActorRole,
	options ExecutionContextOptions,
	subagentEligible bool,
) {
	allowed := []string{"get_execution"}
	emit := func(forbidden []string) {
		w.stringList(2, "allowed_actions", "action", allowed)
		w.stringList(2, "forbidden_actions", "action", forbidden)
	}
	if options.ObserveOnly {
		emit(append(slices.Clone(baseExecutionMutationActions), "treat_observation_as_work_binding"))
		return
	}
	if subagentEligible {
		allowed = append(allowed, "subagent/spawn")
	}
	forbidden := make([]string, 0)
	current := view.snapshot.Execution.Status.Current()
	transientCoordinator := role == ExecutionActorCoordinator && current && strings.TrimSpace(view.snapshot.Execution.GoalID) == ""
	if !current {
		emit(slices.Clone(baseExecutionMutationActions))
		return
	}
	if options.PlanMode {
		if role == ExecutionActorCoordinator {
			allowed = append(allowed, "prepare_plan_execution")
			forbidden = append(forbidden, "plan_execution")
		}
		if transientCoordinator {
			allowed = append(allowed, "abandon_execution")
		} else {
			forbidden = append(forbidden, "abandon_execution")
		}
		forbidden = append(forbidden, "execute_work_in_plan_mode")
		forbidden = append(forbidden, baseExecutionMutationActions[3:]...)
		forbidden = append(forbidden, "subagent/spawn")
		emit(forbidden)
		return
	}
	availability := view.actionAvailability(options.ActorAgentID)
	setAvailability := func(action string, available bool) {
		if available {
			allowed = append(allowed, action)
			return
		}
		forbidden = append(forbidden, action)
	}
	switch role {
	case ExecutionActorCoordinator:
		allowed = append(allowed, "audit_execution_alignment")
		setAvailability("prepare_plan_execution", availability.canRevisePlan || transientCoordinator)
		setAvailability("plan_execution", availability.canRevisePlan || transientCoordinator)
		setAvailability("abandon_execution", transientCoordinator)
		setAvailability("assign_work", availability.hasReadyWork)
		setAvailability("assign_work_batch", availability.hasReadyWork && !options.WorkBound && !options.ReviewBound)
		setAvailability("configure_dispatch", view.snapshot.Plan != nil && !options.WorkBound && !options.ReviewBound)
		setAvailability("submit_work", availability.hasOwnedSubmittableAssignment)
		setAvailability("record_checkpoint", availability.hasOwnedSubmittableAssignment && !options.ReviewBound)
		setAvailability("review_work", availability.hasPendingReview)
		setAvailability("block_work", availability.hasBlockableWork)
		setAvailability("resume_work", availability.hasResumableWork)
		setAvailability("take_over_work", availability.hasCurrentAssignment)
		setAvailability("promote_execution_to_goal", transientCoordinator && len(options.GoalPromotionBlockers) == 0)
		forbidden = append(forbidden, "duplicate_assigned_produce_scope", "accept_without_evidence", "treat_runtime_stop_as_acceptance")
	case ExecutionActorMember:
		allowed = append(allowed, "audit_execution_alignment")
		setAvailability("submit_work", availability.hasOwnedSubmittableAssignment)
		setAvailability("record_checkpoint", availability.hasOwnedSubmittableAssignment && !options.ReviewBound)
		setAvailability("review_work", availability.hasPendingReview)
		setAvailability("block_work", availability.hasOwnedCurrentAssignment)
		setAvailability("resume_work", availability.hasOwnedResumableWork)
		forbidden = append(forbidden,
			"prepare_plan_execution", "plan_execution", "abandon_execution",
			"assign_work", "assign_work_batch", "configure_dispatch", "record_checkpoint",
			"take_over_work", "promote_execution_to_goal",
			"mutate_shared_plan", "mutate_sibling_work", "complete_shared_goal",
		)
	case ExecutionActorSubagent:
		forbidden = append(forbidden, baseExecutionMutationActions...)
		forbidden = append(forbidden, "mutate_shared_plan", "assign_room_member", "accept_submission", "complete_goal")
	}
	if !subagentEligible {
		forbidden = append(forbidden, "subagent/spawn")
	}
	emit(forbidden)
}

type executionActionAvailability struct {
	canRevisePlan                 bool
	hasReadyWork                  bool
	hasOwnedCurrentAssignment     bool
	hasOwnedSubmittableAssignment bool
	hasPendingReview              bool
	hasBlockableWork              bool
	hasResumableWork              bool
	hasOwnedResumableWork         bool
	hasCurrentAssignment          bool
}

func (view executionContextView) actionAvailability(actorAgentID string) executionActionAvailability {
	actorAgentID = strings.TrimSpace(actorAgentID)
	availability := executionActionAvailability{}
	for _, ready := range view.ready {
		if ready {
			availability.hasReadyWork = true
			break
		}
	}
	for workItemID, assignment := range view.currentAssignments {
		state, exists := view.states[workItemID]
		planItem, inCurrentPlan := view.planItems[workItemID]
		if !exists || !inCurrentPlan || state.CurrentSpecID != assignment.SpecID ||
			planItem.SpecID != assignment.SpecID || view.unreviewedSubmissionForSpec(workItemID, assignment.SpecID) != nil {
			continue
		}
		availability.hasCurrentAssignment = true
		if assignment.OwnerAgentID != actorAgentID {
			continue
		}
		availability.hasOwnedCurrentAssignment = true
		if state.Status != protocol.WorkItemStatusOpen {
			continue
		}
		submission, submitted := view.submissions[workItemID]
		if !submitted {
			availability.hasOwnedSubmittableAssignment = true
			continue
		}
		if _, reviewed := view.acceptances[submission.ID]; reviewed {
			availability.hasOwnedSubmittableAssignment = true
		}
	}
	availability.hasPendingReview = len(view.pendingReviewWorkItemIDs(actorAgentID)) > 0
	availability.canRevisePlan = !view.hasUnreviewedSubmission()
	availability.hasResumableWork = len(view.resumableWorkItemIDs(ExecutionActorCoordinator, actorAgentID)) > 0
	availability.hasOwnedResumableWork = len(view.resumableWorkItemIDs(ExecutionActorMember, actorAgentID)) > 0
	for workItemID, item := range view.planItems {
		state, exists := view.states[workItemID]
		if !exists || state.CurrentSpecID != item.SpecID ||
			view.unreviewedSubmissionForSpec(workItemID, item.SpecID) != nil ||
			view.acceptedWorkItemSpec[workSpecKey(workItemID, item.SpecID)] {
			continue
		}
		if state.Status == protocol.WorkItemStatusWaitingInput {
			availability.hasBlockableWork = true
			break
		}
		if state.Status != protocol.WorkItemStatusOpen {
			continue
		}
		assignment, hasAssignment := view.currentAssignments[workItemID]
		if view.ready[workItemID] ||
			(hasAssignment && assignment.SpecID == item.SpecID && view.unreviewedSubmissionForSpec(workItemID, item.SpecID) == nil) {
			availability.hasBlockableWork = true
			break
		}
	}
	return availability
}

func (view executionContextView) pendingReviewWorkItemIDs(actorAgentID string) []string {
	workItemIDs := make([]string, 0)
	for workItemID, submission := range view.submissions {
		if _, reviewed := view.acceptances[submission.ID]; reviewed {
			continue
		}
		planItem, inCurrentPlan := view.planItems[workItemID]
		work, hasWork := view.workItems[workItemID]
		spec, hasSpec := view.specs[submission.SpecID]
		assignment, hasAssignment := view.assignments[submission.AssignmentID]
		if view.snapshot.Plan == nil || !inCurrentPlan || !hasWork || !hasSpec || !hasAssignment ||
			submission.ExecutionID != view.snapshot.Execution.ID ||
			submission.PlanID != view.snapshot.Plan.ID ||
			planItem.SpecID != submission.SpecID ||
			work.ExecutionID != view.snapshot.Execution.ID ||
			spec.WorkItemID != workItemID ||
			spec.ExecutionID != view.snapshot.Execution.ID ||
			assignment.ExecutionID != view.snapshot.Execution.ID ||
			assignment.PlanID != view.snapshot.Plan.ID ||
			assignment.WorkItemID != workItemID ||
			assignment.SpecID != submission.SpecID {
			continue
		}
		if view.snapshot.Execution.ScopeKind == protocol.ExecutionScopeRoom &&
			strings.TrimSpace(assignment.ReturnToAgentID) != strings.TrimSpace(actorAgentID) {
			continue
		}
		workItemIDs = append(workItemIDs, workItemID)
	}
	slices.Sort(workItemIDs)
	return workItemIDs
}

func (view executionContextView) hasUnreviewedSubmission() bool {
	for workItemID, item := range view.planItems {
		if view.unreviewedSubmissionForSpec(workItemID, item.SpecID) != nil {
			return true
		}
	}
	return false
}

func (view executionContextView) unreviewedSubmissionForSpec(workItemID, specID string) *protocol.WorkSubmission {
	for _, submission := range view.submissions {
		if submission.WorkItemID != workItemID || submission.SpecID != specID {
			continue
		}
		if _, reviewed := view.acceptances[submission.ID]; !reviewed {
			item := submission
			return &item
		}
	}
	return nil
}

func renderResolvedDependencies(w xmlWriter, view executionContextView, workItemID string) {
	dependencies := view.resolvedDependencies(workItemID)
	w.boundedBlock(6, "resolved_dependencies", len(dependencies), protocol.ExecutionProjectionCollectionLimit, func() {
		for _, resolved := range dependencies[:min(len(dependencies), protocol.ExecutionProjectionCollectionLimit)] {
			w.block(8, "dependency", []xmlAttr{xa("kind", string(resolved.dependency.Kind)), xa("status", resolved.status)}, func() {
				w.empty(10, "upstream",
					xa("work_item_id", resolved.workItem.ID),
					xa("logical_key", resolved.workItem.LogicalKey),
					xa("spec_id", resolved.planItem.SpecID),
				)
				w.stringList(10, "blockers", "blocker", resolved.blockers)
				if resolved.submission != nil && resolved.acceptance != nil {
					w.block(10, "accepted_submission", []xmlAttr{xa("id", resolved.submission.ID)}, func() {
						w.text(12, "result_summary", resolved.submission.ResultSummary)
						w.sortedUniqueStringList(12, "result_refs", "ref", resolved.submission.ResultRefs)
						w.sortedUniqueStringList(12, "evidence", "item", resolved.submission.Evidence)
					})
					w.block(10, "acceptance", []xmlAttr{xa("id", resolved.acceptance.ID)}, func() {
						renderCriteriaResults(w, 12, resolved.acceptance.CriteriaResults, true)
					})
				}
			})
		}
	})
}

func renderCriteriaResults(w xmlWriter, indent int, results []protocol.WorkAcceptanceCriterionResult, sortAndUnique bool) {
	values := slices.Clone(results)
	if sortAndUnique {
		slices.SortFunc(values, func(left, right protocol.WorkAcceptanceCriterionResult) int {
			return strings.Compare(strings.TrimSpace(left.Criterion), strings.TrimSpace(right.Criterion))
		})
	}
	w.boundedBlock(indent, "criteria_results", len(values), protocol.ExecutionProjectionCollectionLimit, func() {
		for _, result := range values[:min(len(values), protocol.ExecutionProjectionCollectionLimit)] {
			w.block(indent+2, "criterion", []xmlAttr{xab("passed", result.Passed)}, func() {
				w.text(indent+4, "requirement", result.Criterion)
				if sortAndUnique {
					w.sortedUniqueStringList(indent+4, "evidence", "item", result.Evidence)
				} else {
					w.stringList(indent+4, "evidence", "item", result.Evidence)
				}
				w.text(indent+4, "note", result.Note)
			})
		}
	})
}

func (view executionContextView) outputScopes(workItemID, specID string) []protocol.WorkOutputScope {
	claims := view.outputClaims[workItemID]
	values := make([]protocol.WorkOutputScope, 0, len(claims))
	seen := make(map[string]struct{}, len(claims))
	for _, claim := range claims {
		if view.snapshot.Plan == nil ||
			claim.ExecutionID != view.snapshot.Execution.ID ||
			claim.PlanID != view.snapshot.Plan.ID ||
			claim.WorkItemID != workItemID ||
			claim.SpecID != specID {
			continue
		}
		normalized, err := protocol.NormalizeWorkOutputScope(protocol.WorkOutputScope{Scope: claim.Scope, Mode: claim.Mode})
		if err != nil {
			continue
		}
		key := normalized.Scope + "\x00" + string(normalized.Mode)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		values = append(values, normalized)
	}
	slices.SortFunc(values, func(left, right protocol.WorkOutputScope) int {
		if compared := strings.Compare(left.Scope, right.Scope); compared != 0 {
			return compared
		}
		return strings.Compare(string(left.Mode), string(right.Mode))
	})
	return values
}

func (view executionContextView) resolvedDependencies(workItemID string) []resolvedDependencyProjection {
	dependencies := slices.Clone(view.dependencies[workItemID])
	slices.SortFunc(dependencies, func(left, right protocol.ExecutionPlanDependency) int {
		if compared := strings.Compare(view.workItems[left.DependsOnWorkItemID].LogicalKey, view.workItems[right.DependsOnWorkItemID].LogicalKey); compared != 0 {
			return compared
		}
		if compared := strings.Compare(left.DependsOnWorkItemID, right.DependsOnWorkItemID); compared != 0 {
			return compared
		}
		return strings.Compare(string(left.Kind), string(right.Kind))
	})
	result := make([]resolvedDependencyProjection, 0, len(dependencies))
	for _, dependency := range dependencies {
		work, workExists := view.workItems[dependency.DependsOnWorkItemID]
		planItem, planItemExists := view.planItems[dependency.DependsOnWorkItemID]
		resolved := resolvedDependencyProjection{dependency: dependency, workItem: work, planItem: planItem}
		if !workExists || !planItemExists ||
			work.ExecutionID != view.snapshot.Execution.ID ||
			planItem.PlanID != dependency.PlanID {
			resolved.status = "unresolved"
			resolved.blockers = []string{"upstream Work Item is outside the current Plan"}
			result = append(result, resolved)
			continue
		}
		resolved.submission, resolved.acceptance = view.acceptedDelivery(work.ID, planItem.SpecID)
		if resolved.submission != nil && resolved.acceptance != nil {
			resolved.status = "accepted"
			result = append(result, resolved)
			continue
		}
		resolved.status, resolved.blockers = view.unacceptedDependencyStatus(work.ID, planItem.SpecID)
		result = append(result, resolved)
	}
	return result
}

func (view executionContextView) acceptedDelivery(workItemID, specID string) (*protocol.WorkSubmission, *protocol.WorkAcceptance) {
	if view.snapshot.Plan == nil {
		return nil, nil
	}
	var selectedSubmission *protocol.WorkSubmission
	var selectedAcceptance *protocol.WorkAcceptance
	for _, acceptance := range view.snapshot.Acceptances {
		if acceptance.Decision != protocol.WorkAcceptanceAccepted ||
			acceptance.ExecutionID != view.snapshot.Execution.ID ||
			acceptance.WorkItemID != workItemID ||
			acceptance.SpecID != specID {
			continue
		}
		submission, exists := view.submissionsByID[acceptance.SubmissionID]
		if !exists ||
			submission.ExecutionID != view.snapshot.Execution.ID ||
			submission.WorkItemID != workItemID ||
			submission.SpecID != specID ||
			submission.ID != acceptance.SubmissionID ||
			submission.AssignmentID != acceptance.AssignmentID {
			continue
		}
		if selectedSubmission == nil ||
			submission.Sequence > selectedSubmission.Sequence ||
			(submission.Sequence == selectedSubmission.Sequence && submission.ID > selectedSubmission.ID) {
			submissionCopy, acceptanceCopy := submission, acceptance
			selectedSubmission, selectedAcceptance = &submissionCopy, &acceptanceCopy
		}
	}
	return selectedSubmission, selectedAcceptance
}

func (view executionContextView) unacceptedDependencyStatus(workItemID, specID string) (string, []string) {
	defaultBlocker := "upstream Work Item current spec is not accepted"
	if state, exists := view.states[workItemID]; exists && state.CurrentSpecID == specID {
		if state.Status == protocol.WorkItemStatusWaitingInput {
			blockers := sortedUniqueValues([]string{state.BlockReason, state.NeededInput})
			if len(blockers) == 0 {
				blockers = []string{defaultBlocker}
			}
			return string(protocol.WorkItemStatusWaitingInput), blockers
		}
		if state.Status != protocol.WorkItemStatusOpen {
			return string(state.Status), []string{defaultBlocker}
		}
	}
	if submission, exists := view.submissions[workItemID]; exists && submission.SpecID == specID {
		if acceptance, reviewed := view.acceptances[submission.ID]; reviewed {
			return string(acceptance.Decision), []string{defaultBlocker}
		}
		return "pending_review", []string{defaultBlocker}
	}
	if assignment, exists := view.currentAssignments[workItemID]; exists && assignment.SpecID == specID {
		if attempt, running := view.runningAttempts[assignment.ID]; running {
			return string(attempt.Status), []string{defaultBlocker}
		}
		return string(assignment.Status), []string{defaultBlocker}
	}
	if view.ready[workItemID] {
		return "ready", []string{defaultBlocker}
	}
	return "not_accepted", []string{defaultBlocker}
}

func sortedUniqueValues(values []string) []string {
	result := make([]string, 0, len(values))
	seen := make(map[string]struct{}, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, exists := seen[value]; exists {
			continue
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}
	slices.Sort(result)
	return result
}

func renderWorkBlock(w xmlWriter, state protocol.WorkItemState, indent int) {
	if state.Status != protocol.WorkItemStatusWaitingInput {
		return
	}
	w.block(indent, "waiting_input", nil, func() {
		w.text(indent+2, "reason", state.BlockReason)
		w.text(indent+2, "needed_input", state.NeededInput)
	})
}

func renderLatestReviewForReadyWork(w xmlWriter, view executionContextView, workItemID, specID string) {
	submission, exists := view.submissions[workItemID]
	if !exists || submission.SpecID != specID {
		return
	}
	acceptance, reviewed := view.acceptances[submission.ID]
	if !reviewed ||
		(acceptance.Decision != protocol.WorkAcceptanceRejected &&
			acceptance.Decision != protocol.WorkAcceptanceChangesRequested) {
		return
	}
	w.block(6, "latest_review", []xmlAttr{xa("submission_id", submission.ID), xa("decision", string(acceptance.Decision))}, func() {
		w.text(8, "feedback", acceptance.Feedback)
		renderCriteriaResults(w, 8, acceptance.CriteriaResults, false)
	})
}

func renderResumeContext(w xmlWriter, state protocol.WorkItemState, indent int) {
	resolution := metadataText(state.Metadata, "last_resume_resolution")
	evidence := metadataTextList(state.Metadata, "last_resume_evidence")
	evidenceTotal := metadataTextListTotal(state.Metadata, "last_resume_evidence", len(evidence))
	if resolution == "" && len(evidence) == 0 {
		return
	}
	w.block(indent, "resume_context", nil, func() {
		w.text(indent+2, "resolution", resolution)
		w.stringListWithTotal(indent+2, "evidence", "item", evidence, evidenceTotal)
	})
}

func metadataText(metadata map[string]any, key string) string {
	text, ok := metadata[key].(string)
	if !ok {
		return ""
	}
	return strings.TrimSpace(text)
}

func metadataTextList(metadata map[string]any, key string) []string {
	switch typed := metadata[key].(type) {
	case []string:
		return normalizeNonEmptyValues(typed)
	case []any:
		values := make([]string, 0, len(typed))
		for _, item := range typed {
			if text, ok := item.(string); ok && strings.TrimSpace(text) != "" {
				values = append(values, strings.TrimSpace(text))
			}
		}
		return values
	default:
		return nil
	}
}

func metadataTextListTotal(metadata map[string]any, key string, fallback int) int {
	switch typed := metadata[key].(type) {
	case []string:
		return len(typed)
	case []any:
		return len(typed)
	default:
		return fallback
	}
}

func projectionStrings(values []string) []string {
	return values[:min(len(values), protocol.ExecutionProjectionCollectionLimit)]
}

func normalizeExecutionActorRole(execution protocol.Execution, options ExecutionContextOptions) ExecutionActorRole {
	switch options.Role {
	case ExecutionActorCoordinator, ExecutionActorMember, ExecutionActorSubagent:
		return options.Role
	}
	if execution.ScopeKind == protocol.ExecutionScopeDM || options.ActorAgentID == strings.TrimSpace(execution.CoordinatorAgentID) {
		return ExecutionActorCoordinator
	}
	return ExecutionActorMember
}

func executionContextLane(role ExecutionActorRole, options ExecutionContextOptions) string {
	switch {
	case options.ObserveOnly:
		return "observation"
	case options.ReviewBound:
		return "review"
	case options.WorkBound:
		return "work"
	case role == ExecutionActorCoordinator:
		return "coordination"
	case role == ExecutionActorSubagent:
		return "subagent"
	default:
		return "conversation"
	}
}

func workSpecKey(workItemID, specID string) string {
	return strings.TrimSpace(workItemID) + "\x00" + strings.TrimSpace(specID)
}

func xmlValue(value string) string {
	var output bytes.Buffer
	_ = xml.EscapeText(&output, []byte(strings.TrimSpace(value)))
	return output.String()
}

func renderDispatchPolicies(output *strings.Builder, snapshot *protocol.ExecutionSnapshot) {
	if len(snapshot.DispatchPolicies) == 0 {
		return
	}
	output.WriteString("\n  <dispatch_policies>")
	for _, p := range snapshot.DispatchPolicies {
		fmt.Fprintf(output, "\n    <policy work_item_id=%q owner=%q reviewer=%q state=%q reason=%q />",
			xmlValue(p.WorkItemID), xmlValue(p.TargetAgentID), xmlValue(p.ReturnToAgentID), xmlValue(p.State), xmlValue(p.Reason))
	}
	output.WriteString("\n  </dispatch_policies>")
}

func renderWorkCheckpoints(output *strings.Builder, snapshot *protocol.ExecutionSnapshot) {
	if len(snapshot.Checkpoints) == 0 {
		return
	}
	w := xmlWriter{sb: output}
	output.WriteString("\n  <checkpoints authority=\"reported_progress_only\" resume=\"reconcile_artifacts_and_receipts_before_effects\">")
	for _, p := range snapshot.Checkpoints {
		fmt.Fprintf(output, "\n    <checkpoint work_item_id=%q attempt_id=%q>", xmlValue(p.WorkItemID), xmlValue(p.AttemptID))
		w.text(6, "summary", p.Summary)
		w.text(6, "next_step", p.NextStep)
		w.stringList(2, "artifact_refs", "ref", p.ArtifactRefs)
		w.stringList(2, "evidence", "item", p.Evidence)
		for _, effect := range p.Effects {
			fmt.Fprintf(output, "\n      <effect operation=%q outcome=%q receipt_ref=%q />",
				xmlValue(effect.Operation), xmlValue(effect.Outcome), xmlValue(effect.ReceiptRef))
		}
		output.WriteString("\n    </checkpoint>")
	}
	output.WriteString("\n  </checkpoints>")
}
