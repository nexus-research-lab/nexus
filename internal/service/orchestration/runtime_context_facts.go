// INPUT: owner/session-scoped Runtime Graph、当前 actor identity 与已授权的 managed Execution snapshot。
// OUTPUT: 只含当前 Agent 的 active/异常/Artifact/control-return，不回放成功工具历史。
// POS: Runtime Graph 到 <nexus_execution_context> 的有界事实反馈层；不生成路线、重试或工具建议。
package orchestration

import (
	"context"
	"slices"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

const runtimeContextFactLimit = 8

func (s *Service) populateRuntimeGraphContext(
	ctx context.Context,
	actor ActorContext,
	snapshot *protocol.ExecutionSnapshot,
	options *ExecutionContextOptions,
) {
	if options == nil || snapshot == nil || strings.TrimSpace(snapshot.Execution.ID) == "" {
		return
	}
	repository, ok := s.repository.(runtimeGraphRepository)
	if !ok || repository == nil {
		return
	}
	graph, err := repository.GetRuntimeGraph(
		ctx,
		strings.TrimSpace(actor.OwnerUserID),
		strings.TrimSpace(actor.SessionKey),
		strings.TrimSpace(snapshot.Execution.ID),
		strings.TrimSpace(snapshot.Execution.RootRoundID),
	)
	if err != nil {
		options.RuntimeGraphUnavailable = true
		return
	}
	if len(graph.Nodes) == 0 && graph.NodeTotal == 0 {
		return
	}
	options.RuntimeGraph = &graph
	options.RuntimeGraphRelation = "current_execution"
}

func renderRuntimeGraphFacts(w xmlWriter, options ExecutionContextOptions) {
	if options.RuntimeGraphUnavailable {
		w.empty(2, "runtime_facts", xa("available", "false"), xa("reason", "projection_unavailable"))
		return
	}
	if options.RuntimeGraph == nil {
		return
	}
	graph := options.RuntimeGraph
	actorAgentID := options.ActorAgentID
	visibleNodes := make([]protocol.ExecutionRuntimeNodeRun, 0)
	visibleNodeByID := make(map[string]protocol.ExecutionRuntimeNodeRun)
	for _, node := range graph.Nodes {
		// Runtime facts 包含未验收的中间输出，即便 coordinator 也只看到本 Agent 的细节。
		if actorAgentID == "" || strings.TrimSpace(node.AgentID) != actorAgentID {
			continue
		}
		// nexus.command 的结果已经由权威 context/outcome 投影，不能再递归带回模型。
		if node.Kind == protocol.ExecutionRuntimeNodeTool && runtimeGraphIsCommandTransport(node) {
			continue
		}
		visibleNodes = append(visibleNodes, node)
		visibleNodeByID[node.ID] = node
	}
	slices.SortFunc(visibleNodes, func(left, right protocol.ExecutionRuntimeNodeRun) int {
		if order := right.UpdatedAt.Compare(left.UpdatedAt); order != 0 {
			return order
		}
		return strings.Compare(right.ID, left.ID)
	})
	nodeTotal := max(graph.NodeTotal, len(graph.Nodes))
	if graph.NodeTotal > 0 {
		nodeTotal = graph.NodeTotal
	}
	edgeTotal := max(graph.EdgeTotal, len(graph.Edges))
	if graph.EdgeTotal > 0 {
		edgeTotal = graph.EdgeTotal
	}
	active := make([]protocol.ExecutionRuntimeNodeRun, 0)
	attention := make([]protocol.ExecutionRuntimeNodeRun, 0)
	for _, node := range visibleNodes {
		if node.Kind == protocol.ExecutionRuntimeNodeAgent {
			continue
		}
		switch node.Status {
		case protocol.ExecutionRuntimeNodeRunning:
			active = append(active, node)
		case protocol.ExecutionRuntimeNodeSucceeded:
			continue
		default:
			attention = append(attention, node)
		}
	}
	var facts strings.Builder
	fw := xmlWriter{sb: &facts}
	renderRuntimeFactNodes(fw, "active_nodes", active)
	renderRuntimeFactNodes(fw, "attention_nodes", attention)
	renderRuntimeFactArtifacts(fw, visibleNodes)
	renderRuntimeFactControlEdges(fw, graph.Edges, visibleNodeByID)
	if facts.Len() == 0 {
		return
	}
	w.block(2, "runtime_facts", []xmlAttr{
		xa("available", "true"),
		xa("mode", "observed_facts_only"),
		xa("relation", options.RuntimeGraphRelation),
		xa("graph_id", graph.GraphID),
		xab("partial", graph.NodesTruncated || graph.EdgesTruncated),
		xai("node_total", int64(nodeTotal)),
		xai("edge_total", int64(edgeTotal)),
		xai("visible_node_total", int64(len(visibleNodes))),
	}, func() { w.sb.WriteString(facts.String()) })
}

func renderRuntimeFactNodes(w xmlWriter, container string, nodes []protocol.ExecutionRuntimeNodeRun) {
	if len(nodes) == 0 {
		return
	}
	w.boundedBlock(4, container, len(nodes), runtimeContextFactLimit, func() {
		for _, node := range nodes[:min(len(nodes), runtimeContextFactLimit)] {
			w.block(6, "node", []xmlAttr{
				xa("id", node.ID),
				xa("kind", string(node.Kind)),
				xa("subject_id", node.SubjectID),
				xa("name", node.Name),
				xa("status", string(node.Status)),
				xa("updated_at", node.UpdatedAt.UTC().Format(time.RFC3339Nano)),
			}, func() {
				if strings.TrimSpace(node.ResultSummary) != "" {
					w.text(8, "result_summary", node.ResultSummary)
				}
				if strings.TrimSpace(node.ErrorSummary) != "" || strings.TrimSpace(node.ErrorCode) != "" {
					w.text(8, "error", node.ErrorSummary, xa("code", node.ErrorCode))
				}
			})
		}
	})
}

func renderRuntimeFactArtifacts(w xmlWriter, nodes []protocol.ExecutionRuntimeNodeRun) {
	type runtimeArtifactFact struct {
		nodeID   string
		artifact protocol.WorkspaceFileArtifactBlock
	}
	facts := make([]runtimeArtifactFact, 0)
	seen := make(map[string]struct{})
	for _, node := range nodes {
		for _, artifact := range runtimeGraphNodeArtifacts(node) {
			key := strings.TrimSpace(artifact.ID)
			if key == "" {
				key = strings.TrimSpace(artifact.SourceToolUseID) + "\x00" + strings.TrimSpace(artifact.Path)
			}
			if key == "\x00" {
				continue
			}
			if _, duplicate := seen[key]; duplicate {
				continue
			}
			seen[key] = struct{}{}
			facts = append(facts, runtimeArtifactFact{nodeID: node.ID, artifact: artifact})
		}
	}
	if len(facts) == 0 {
		return
	}
	w.boundedBlock(4, "artifacts", len(facts), runtimeContextFactLimit, func() {
		for _, fact := range facts[:min(len(facts), runtimeContextFactLimit)] {
			w.empty(6, "artifact",
				xa("node_id", fact.nodeID),
				xa("tool_use_id", fact.artifact.SourceToolUseID),
				xa("path", fact.artifact.Path),
				xa("kind", fact.artifact.ArtifactKind),
			)
		}
	})
}

func renderRuntimeFactControlEdges(
	w xmlWriter,
	edges []protocol.ExecutionRuntimeEdgeRun,
	visibleNodeByID map[string]protocol.ExecutionRuntimeNodeRun,
) {
	controlEdges := make([]protocol.ExecutionRuntimeEdgeRun, 0)
	for _, edge := range edges {
		if edge.Kind != protocol.ExecutionRuntimeEdgeRetry && edge.Kind != protocol.ExecutionRuntimeEdgeLoopBack {
			continue
		}
		if _, ok := visibleNodeByID[edge.SourceNodeID]; !ok {
			continue
		}
		if _, ok := visibleNodeByID[edge.TargetNodeID]; !ok {
			continue
		}
		controlEdges = append(controlEdges, edge)
	}
	if len(controlEdges) == 0 {
		return
	}
	slices.SortFunc(controlEdges, func(left, right protocol.ExecutionRuntimeEdgeRun) int {
		if order := right.CreatedAt.Compare(left.CreatedAt); order != 0 {
			return order
		}
		return strings.Compare(right.ID, left.ID)
	})
	w.boundedBlock(4, "control_edges", len(controlEdges), runtimeContextFactLimit, func() {
		for _, edge := range controlEdges[:min(len(controlEdges), runtimeContextFactLimit)] {
			source := visibleNodeByID[edge.SourceNodeID]
			target := visibleNodeByID[edge.TargetNodeID]
			w.empty(6, "edge",
				xa("id", edge.ID),
				xa("kind", string(edge.Kind)),
				xa("source_node_id", edge.SourceNodeID),
				xa("source_subject_id", source.SubjectID),
				xa("target_node_id", edge.TargetNodeID),
				xa("target_subject_id", target.SubjectID),
				xa("observed_at", edge.CreatedAt.UTC().Format(time.RFC3339Nano)),
			)
		}
	})
}
