// INPUT: 写入状态的基线与当前内容。
// OUTPUT: 写入结束行数统计在基线可信与未知两种情况下的回归。
// POS: workspace 实时写入 diff 统计单元测试。
package workspace

import "testing"

func TestSettledDiffStatsRequiresKnownBaseline(t *testing.T) {
	after := "a\nb"
	if stats := settledDiffStats(&activeWriteState{Current: &after}); stats != nil {
		t.Fatalf("基线未知时不应报告行数统计: %+v", stats)
	}
	empty := ""
	stats := settledDiffStats(&activeWriteState{BeforeContent: &empty, BaselineKnown: true, Current: &after})
	if stats == nil || stats.Additions != 2 || stats.Deletions != 0 {
		t.Fatalf("新建文件应按空基线统计: %+v", stats)
	}
}
