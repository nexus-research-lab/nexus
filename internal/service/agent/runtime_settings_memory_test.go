package agent

import "testing"

// 默认整理间隔为 1 小时，已有显式配置不被覆盖。
func TestProjectDefaultMemorySettingsDreamInterval(t *testing.T) {
	settings := map[string]any{}
	projectDefaultMemorySettings(settings)
	dream := settings["memory"].(map[string]any)["dream"].(map[string]any)
	if dream["enabled"] != true || dream["minHours"] != 1 {
		t.Fatalf("dream defaults = %#v", dream)
	}

	custom := map[string]any{"memory": map[string]any{"dream": map[string]any{"minHours": 6.0}}}
	projectDefaultMemorySettings(custom)
	if got := custom["memory"].(map[string]any)["dream"].(map[string]any)["minHours"]; got != 6.0 {
		t.Fatalf("explicit minHours overwritten: %v", got)
	}
}
