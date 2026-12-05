package workspace

import (
	"errors"
	"os"
	"sort"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

func sortHistoryRows(rows []protocol.Message) {
	sort.SliceStable(rows, func(i int, j int) bool {
		return compareHistoryRowOrder(rows[i], rows[j]) < 0
	})
}

func compareHistoryRowOrder(left protocol.Message, right protocol.Message) int {
	leftTimestamp := messageTimestamp(left)
	rightTimestamp := messageTimestamp(right)
	if leftTimestamp != rightTimestamp {
		if leftTimestamp < rightTimestamp {
			return -1
		}
		return 1
	}

	leftRoundID := stringFromAny(left["round_id"])
	rightRoundID := stringFromAny(right["round_id"])
	if leftRoundID != "" && leftRoundID == rightRoundID {
		leftOrder := historyRoleOrder(left)
		rightOrder := historyRoleOrder(right)
		if leftOrder != rightOrder {
			if leftOrder < rightOrder {
				return -1
			}
			return 1
		}
	}
	leftDisplayOrder := protocol.Int64FromAny(left["display_order"])
	rightDisplayOrder := protocol.Int64FromAny(right["display_order"])
	if leftDisplayOrder != 0 && rightDisplayOrder != 0 && leftDisplayOrder != rightDisplayOrder {
		if leftDisplayOrder < rightDisplayOrder {
			return -1
		}
		return 1
	}
	leftControl := terminalControlMessage(left)
	rightControl := terminalControlMessage(right)
	if leftControl != rightControl {
		// Goal continuation 只有在 host control 已经 durable 后才允许启动；
		// 两者落在同一毫秒时，这条因果关系比跨存储来源的合并顺序更可靠。
		if leftControl {
			return -1
		}
		return 1
	}

	// 不同 round 在同一毫秒且没有共同 display_order 时，保留各历史来源完成
	// 合并后的稳定顺序。随机 message_id 的字典序不能反向重排用户控制记录
	// 与随后启动的 Goal continuation。
	return 0
}

func historyRoleOrder(row protocol.Message) int {
	switch stringFromAny(row["role"]) {
	case "user":
		return 0
	case "assistant", "system", "task_progress":
		return 1
	case "result":
		return 2
	default:
		return 3
	}
}

type HistoryPageQuery struct {
	Limit                int
	BeforeRoundID        string
	BeforeRoundTimestamp int64
	AroundRoundID        string
	AroundLimit          int
}

// transcriptMarkerAlignment 是一次 marker 对齐的结果。
type transcriptMarkerAlignment struct {
	markers []transcriptRoundMarker
	turns   []transcriptUserTurn
	// matches 与 turns 一一对应，Index 是 marker 在 markers 中的下标；没有 marker 时为空。
	matches []transcriptMarkerMatch
}

// alignTranscriptUserTurns 对齐整条主链的用户轮次。
func alignTranscriptUserTurns(turns []transcriptUserTurn, roundMarkers []transcriptRoundMarker) transcriptMarkerAlignment {
	return transcriptMarkerAlignment{
		markers: roundMarkers,
		turns:   turns,
		matches: matchTranscriptRoundMarkerIndexes(turns, roundMarkers),
	}
}

// aligned 返回各用户轮次对齐到的 marker，供投影按轮次顺序消费；没有 marker 时为 nil。
func (a transcriptMarkerAlignment) aligned() []transcriptRoundMarker {
	return alignedTranscriptRoundMarkers(a.markers, a.matches)
}

// RemoveOverlayRounds 从 Nexus overlay 中物理移除指定 round 的本地历史行。
func (s *AgentHistoryStore) RemoveOverlayRounds(
	workspacePath string,
	sessionKey string,
	roundIDs []string,
) (removedRows int, resultErr error) {
	removeSet := buildRoundRemoveSet(roundIDs)
	if len(removeSet) == 0 {
		return 0, nil
	}
	// overlay 裁剪成功（含没有可裁的行）后，同步删掉写时投影表里这些轮次：transcript 原生回复只在表里有副本。
	defer func() {
		if resultErr == nil {
			s.removeDMConversationRounds(workspacePath, sessionKey, removeSet)
		}
	}()

	overlayRoot, overlayPath, err := s.sessionOverlay(workspacePath, sessionKey)
	if err != nil {
		return 0, err
	}
	rows, err := s.files.readJSONLAt(overlayRoot, overlayPath)
	if errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}

	removed := 0
	nextRows := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		if shouldRemoveOverlayRow(row, removeSet) {
			removed++
			continue
		}
		nextRows = append(nextRows, row)
	}
	if removed == 0 {
		return 0, nil
	}
	if err = s.files.replaceJSONLAt(overlayRoot, overlayPath, nextRows); err != nil {
		return 0, err
	}
	return removed, nil
}

func buildRoundRemoveSet(roundIDs []string) map[string]struct{} {
	result := make(map[string]struct{}, len(roundIDs))
	for _, roundID := range roundIDs {
		if trimmed := strings.TrimSpace(roundID); trimmed != "" {
			result[trimmed] = struct{}{}
		}
	}
	return result
}

func shouldRemoveOverlayRow(row map[string]any, removeSet map[string]struct{}) bool {
	if _, ok := removeSet[stringFromAny(row["round_id"])]; ok {
		return true
	}
	if stringFromAny(row[overlayKindField]) != "history_rewrite" {
		return false
	}
	_, ok := removeSet[stringFromAny(row["target_round_id"])]
	return ok
}
