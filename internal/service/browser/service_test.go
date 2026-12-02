package browser

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"
)

// attach 注册一个配置的扩展连接，返回连接 ID 与它收到的命令。
func attach(t *testing.T, service *Service, instance string, label string) (uint64, <-chan map[string]any) {
	t.Helper()
	commands := make(chan map[string]any, 8)
	id, detach := service.Attach(Handshake{
		ExtensionVersion: "0.9.0", BrowserName: "Google Chrome", Instance: instance, Generation: "generation-" + instance, Label: label,
	}, func(_ context.Context, payload any) error {
		commands <- payload.(map[string]any)
		return nil
	}, nil)
	t.Cleanup(detach)
	return id, commands
}

// call 在后台执行一个动作，回执 response 后返回结果。
func call(t *testing.T, service *Service, clientID uint64, commands <-chan map[string]any, session string, action string, input map[string]any, response map[string]any) (map[string]any, map[string]any, error) {
	t.Helper()
	type outcome struct {
		result map[string]any
		err    error
	}
	done := make(chan outcome, 1)
	go func() {
		result, err := service.Execute(context.Background(), session, "round-a", "Agent A", action, input, false)
		done <- outcome{result, err}
	}()
	select {
	case command := <-commands:
		service.Resolve(clientID, command["id"].(string), response, "")
		got := <-done
		return command, got.result, got.err
	case got := <-done:
		return nil, got.result, got.err
	case <-time.After(time.Second):
		t.Fatal("未收到 Browser 命令")
		return nil, nil, nil
	}
}

func TestExecuteKeepsTabOwnershipInsideRuntimeSession(t *testing.T) {
	service := NewService()
	id, commands := attach(t, service, "browser-a", "")

	command, result, err := call(t, service, id, commands, "session-a", "navigate", map[string]any{"url": "https://example.com"},
		map[string]any{"tab_id": float64(42), "tab_ref": "ref-42", "owned": true, "url": "https://example.com"})
	if err != nil || result["tab_id"] != float64(42) {
		t.Fatalf("navigate = %+v, %v", result, err)
	}
	params := command["params"].(map[string]any)
	if _, exists := params["tab_id"]; exists || params["session"] != "session-a" || params["group_title"] != "Agent A" {
		t.Fatalf("首次导航参数 = %+v", params)
	}

	command, _, err = call(t, service, id, commands, "session-a", "navigate", map[string]any{"url": "https://example.org", "new_tab": true},
		map[string]any{"tab_id": float64(43), "tab_ref": "ref-43", "owned": true})
	if _, exists := command["params"].(map[string]any)["tab_id"]; exists || err != nil {
		t.Fatalf("new_tab 不应复用旧标签页: %+v, %v", command, err)
	}

	command, _, err = call(t, service, id, commands, "session-a", "list_tabs", nil, map[string]any{
		"scope": "session",
		"tabs": []any{
			map[string]any{"tab_id": float64(42), "tab_ref": "ref-42"},
			map[string]any{"tab_id": float64(43), "tab_ref": "ref-43"},
		},
	})
	if refs := command["params"].(map[string]any)["tab_refs"].([]string); err != nil || !slices.Equal(refs, []string{"ref-42", "ref-43"}) {
		t.Fatalf("list_tabs = %+v, %v", command, err)
	}

	command, _, err = call(t, service, id, commands, "session-a", "evaluate", map[string]any{"code": "1", "world": "isolated"}, map[string]any{"value": "1"})
	if params := command["params"].(map[string]any); err != nil || params["tab_id"] != int64(43) || params["tab_ref"] != "ref-43" {
		t.Fatalf("evaluate 未使用最新 Session tab: %+v, %v", command, err)
	}

	if _, err := service.Execute(context.Background(), "session-b", "round-b", "Agent B", "evaluate", map[string]any{"code": "1"}, false); err == nil {
		t.Fatal("另一 Session 不应继承 session-a 的标签页")
	}
}

func TestPrepareParamsCoversBrowserCapabilityInputs(t *testing.T) {
	service := NewService()
	service.sessions["session-a"] = browserSession{
		activeTabRef: "ref-42",
		tabs:         map[string]browserTab{"ref-42": {id: 42, ref: "ref-42"}},
	}

	allTabs, _, err := service.prepareParams("session-a", "Agent A", "list_tabs", map[string]any{"scope": "all"})
	if _, exists := allTabs["tab_refs"]; err != nil || allTabs["scope"] != "all" || exists {
		t.Fatalf("list_tabs all params = %+v, err = %v", allTabs, err)
	}
	if attached, _, err := service.prepareParams("session-a", "Agent A", "attach_tab", map[string]any{"tab_ref": "ref-99"}); err != nil || attached["tab_ref"] != "ref-99" {
		t.Fatalf("attach_tab params = %+v, err = %v", attached, err)
	}
	if _, _, err := service.prepareParams("session-a", "Agent A", "attach_tab", map[string]any{"tab_id": 99}); err == nil {
		t.Fatal("attach_tab 不应接受可复用的整数 tab_id")
	}
	if marked, _, err := service.prepareParams("session-a", "Agent A", "mark_tab", map[string]any{"mark": "deliverable"}); err != nil || marked["tab_ref"] != "ref-42" {
		t.Fatalf("mark_tab params = %+v, err = %v", marked, err)
	}
	click, _, err := service.prepareParams("session-a", "Agent A", "click", map[string]any{"x": json.Number("12.5"), "y": json.Number("24.5")})
	if err != nil || click["tab_id"] != int64(42) || click["x"] != 12.5 {
		t.Fatalf("click params = %+v, err = %v", click, err)
	}

	for _, test := range []struct {
		action string
		input  map[string]any
	}{
		{"screenshot", map[string]any{"quality": json.Number("80"), "full_page": true}},
		{"evaluate", map[string]any{"code": "Promise.resolve(true)", "timeout_ms": json.Number("30000")}},
		{"console", map[string]any{"cmd": "list", "max_results": json.Number("10")}},
		{"history", map[string]any{"start_time": json.Number("100"), "end_time": json.Number("200"), "max_results": json.Number("50")}},
		{"key", map[string]any{"key": map[string]any{"key": "Enter", "code": "Enter", "key_code": 13}}},
		{"insert_text", map[string]any{"text": "hi"}},
		{"hover", map[string]any{"x": 1, "y": 2}},
		{"drag", map[string]any{"from": map[string]any{"x": 1, "y": 2}, "to": map[string]any{"x": 3, "y": 4}}},
		{"upload", map[string]any{"selector": "input[type=file]", "files": []any{"/tmp/a.txt"}}},
	} {
		if _, _, err := service.prepareParams("session-a", "Agent A", test.action, test.input); err != nil {
			t.Errorf("%s params error = %v", test.action, err)
		}
	}
	for _, test := range []struct {
		action string
		input  map[string]any
	}{
		{"drag", map[string]any{"from": map[string]any{"x": 1, "y": 2}, "to": map[string]any{"x": 3}}},
		{"click", map[string]any{"selector": "#go"}},
		{"key", map[string]any{"keys": "Enter"}},
		{"snapshot", nil},
		{"fill", map[string]any{"selector": "#q", "value": "x"}},
	} {
		if _, _, err := service.prepareParams("session-a", "Agent A", test.action, test.input); err == nil {
			t.Errorf("%s %+v 应被拒绝", test.action, test.input)
		}
	}
}

func TestFinalizeRoundKeepsOnlyHandoffAndOtherRounds(t *testing.T) {
	service := NewService()
	id, commands := attach(t, service, "browser-a", "")
	service.sessions["session-a"] = browserSession{
		instance:     "browser-a",
		activeTabRef: "ref-4",
		tabs: map[string]browserTab{
			"ref-1": {id: 1, ref: "ref-1", owned: true, roundID: "round-a"},
			"ref-2": {id: 2, ref: "ref-2", roundID: "round-a"},
			"ref-3": {id: 3, ref: "ref-3", owned: true, roundID: "round-a", mark: "deliverable"},
			"ref-4": {id: 4, ref: "ref-4", owned: true, roundID: "round-a", mark: "handoff"},
			"ref-5": {id: 5, ref: "ref-5", owned: true, roundID: "round-b"},
		},
	}

	errCh := make(chan error, 1)
	go func() { errCh <- service.FinalizeRound(context.Background(), "session-a", "round-a") }()
	command := <-commands
	if got, _ := command["params"].(map[string]any)["tab_refs"].([]string); command["action"] != "finalize_round" || !slices.Equal(got, []string{"ref-1", "ref-2", "ref-3", "ref-4"}) {
		t.Fatalf("收尾命令 = %+v", command)
	}
	service.Resolve(id, command["id"].(string), map[string]any{"closed": 1, "released": 2, "handoff": 1}, "")
	if err := <-errCh; err != nil {
		t.Fatalf("FinalizeRound() error = %v", err)
	}
	state := service.sessions["session-a"]
	if len(state.tabs) != 2 || state.tabs["ref-4"].roundID != "" || state.tabs["ref-4"].mark != "" {
		t.Fatalf("收尾后的 Session = %+v", state)
	}
	if _, ok := state.tabs["ref-5"]; !ok {
		t.Fatal("其他 round 的标签页不应被清理")
	}
}

func TestStatusExplainsIncompatibleExtension(t *testing.T) {
	service := NewService()
	service.ObserveIncompatibleHandshake("0.6.0", "4")
	status := service.Status()
	if status["connection_state"] != "incompatible" || status["observed_extension_version"] != "0.6.0" || status["observed_protocol_version"] != "4" {
		t.Fatalf("incompatible status = %+v", status)
	}
	attach(t, service, "browser-a", "")
	status = service.Status()
	if status["connection_state"] != "connected" || status["extension_version"] != "0.9.0" || status["browser_name"] != "Google Chrome" {
		t.Fatalf("connected status = %+v", status)
	}
}

func TestMultipleProfilesStayConnectedAndRouteBySession(t *testing.T) {
	service := NewService()
	workID, workCommands := attach(t, service, "work-1234", "工作")
	homeID, homeCommands := attach(t, service, "home-5678", "")

	// 第二个配置连接不会挤掉第一个。
	profiles := service.Status()["profiles"].([]map[string]any)
	if len(profiles) != 2 {
		t.Fatalf("profiles = %+v", profiles)
	}
	// 没有标签的会话走最近聚焦的配置。
	service.ObserveEvent(workID, "focus", nil)
	if profiles := service.Status()["profiles"].([]map[string]any); profiles[0]["label"] != "工作" || profiles[0]["default"] != true {
		t.Fatalf("默认配置应是最近聚焦的: %+v", profiles)
	}
	if _, _, err := call(t, service, workID, workCommands, "session-a", "navigate", map[string]any{"url": "https://a.test"},
		map[string]any{"tab_id": float64(1), "tab_ref": "w-1", "owned": true}); err != nil {
		t.Fatal(err)
	}
	// 用户切到另一个配置后，已有标签的会话仍留在原配置；新会话跟随焦点。
	service.ObserveEvent(homeID, "focus", nil)
	if command, _, err := call(t, service, workID, workCommands, "session-a", "reload", nil, map[string]any{"tab_id": float64(1)}); err != nil || command == nil {
		t.Fatalf("session-a 应留在工作配置: %v", err)
	}
	if _, _, err := call(t, service, homeID, homeCommands, "session-b", "attach_active", nil,
		map[string]any{"tab_id": float64(7), "tab_ref": "h-7"}); err != nil {
		t.Fatalf("session-b 应走当前聚焦的配置: %v", err)
	}
	if current := service.Profiles("session-a")["profiles"].([]map[string]any); current[1]["current"] != true || current[1]["label"] != "工作" {
		t.Fatalf("Profiles(session-a) = %+v", current)
	}

	// 有标签时不能直接切走；显式选择后无标签的会话固定在所选配置。
	if _, err := service.Execute(context.Background(), "session-a", "round-a", "", "use_profile", map[string]any{"profile": "Google Chrome"}, false); err == nil ||
		!strings.Contains(err.Error(), "close_session") {
		t.Fatalf("有标签时切换应被拒绝: %v", err)
	}
	if _, err := service.Execute(context.Background(), "session-c", "round-a", "", "use_profile", map[string]any{"profile": "工作"}, false); err != nil {
		t.Fatal(err)
	}
	if command, _, err := call(t, service, workID, workCommands, "session-c", "attach_active", nil, map[string]any{"tab_id": float64(2), "tab_ref": "w-2"}); err != nil || command == nil {
		t.Fatalf("session-c 应走所选配置: %v", err)
	}

	// 绑定的配置断开时报错，不悄悄换到另一个配置；另一个配置的会话不受影响。
	service.Detach(workID)
	if _, err := service.Execute(context.Background(), "session-a", "round-a", "", "reload", nil, false); err == nil || !strings.Contains(err.Error(), "已断开") {
		t.Fatalf("断开后应报错: %v", err)
	}
	if _, ok := service.sessions["session-b"]; !ok {
		t.Fatal("另一个配置的会话不应被清除")
	}
}

func TestReconnectWithNewGenerationOnlyClearsThatProfile(t *testing.T) {
	service := NewService()
	attach(t, service, "work", "")
	attach(t, service, "home", "")
	service.sessions["a"] = browserSession{instance: "work", activeTabRef: "w", tabs: map[string]browserTab{"w": {id: 1, ref: "w"}}}
	service.sessions["b"] = browserSession{instance: "home", activeTabRef: "h", tabs: map[string]browserTab{"h": {id: 2, ref: "h"}}}
	service.Attach(Handshake{Instance: "work", Generation: "restarted"}, func(context.Context, any) error { return nil }, nil)
	if _, ok := service.sessions["a"]; ok {
		t.Fatal("扩展重启后旧标签引用应失效")
	}
	if _, ok := service.sessions["b"]; !ok {
		t.Fatal("其他配置的会话不应受影响")
	}
}

func TestObserveEventInheritsChildTabInsideSourceSession(t *testing.T) {
	service := NewService()
	id, _ := attach(t, service, "browser", "")
	service.sessions["session-a"] = browserSession{
		instance:     "browser",
		activeTabRef: "ref-42",
		tabs:         map[string]browserTab{"ref-42": {id: 42, ref: "ref-42"}},
	}
	active := func() string {
		params, _, err := service.prepareParams("session-a", "Agent A", "evaluate", map[string]any{"code": "1"})
		if err != nil {
			t.Fatal(err)
		}
		return params["tab_ref"].(string)
	}

	if !service.ObserveEvent(id, "tab_created", map[string]any{
		"session": "session-a", "source_tab_ref": "ref-42", "tab": map[string]any{"tab_id": float64(43), "tab_ref": "ref-43"},
	}) || active() != "ref-43" {
		t.Fatal("来源标签页创建的子标签页应继承 Session")
	}
	if service.ObserveEvent(id, "tab_created", map[string]any{
		"session": "session-a", "source_tab_ref": "unknown", "tab": map[string]any{"tab_id": float64(44), "tab_ref": "ref-44"},
	}) {
		t.Fatal("未知来源标签页不应注入 Session")
	}
	if !service.ObserveEvent(id, "tab_activated", map[string]any{
		"session": "session-a", "tab": map[string]any{"tab_id": float64(42), "tab_ref": "ref-42"},
	}) || active() != "ref-42" {
		t.Fatal("已归属标签页激活事件应更新 Session")
	}
	if !service.ObserveEvent(id, "tab_removed", map[string]any{"session": "session-a", "tab_ref": "ref-42"}) || active() != "ref-43" {
		t.Fatal("标签页关闭事件应移除 Session 引用")
	}
}

func TestChromeExtraUseProfileStringAmbiguityAndScreenshot(t *testing.T) {
	service := NewService()
	attach(t, service, "aaa1-work", "工作")
	attach(t, service, "bbb2-home", "个人")
	chrome := service.Extras(Identity{SessionKey: "s1", RoundID: "r1"})["chrome"]

	// chrome('use_profile', '工作') 支持直接传字符串，且不触发自动 state。
	extra, err := chrome(context.Background(), []any{"use_profile", "工作"})
	if err != nil {
		t.Fatalf("use_profile string failed: %v", err)
	}
	if extra.MutatesPage || extra.Value.(map[string]any)["id"] != "aaa1-work" {
		t.Fatalf("unexpected use_profile result: %#v", extra)
	}

	// 同名配置存在歧义时报错并提示完整名称。
	attach(t, service, "ccc3-work", "工作")
	if _, err := chrome(context.Background(), []any{"use_profile", "工作"}); err == nil || !strings.Contains(err.Error(), "完整名称") {
		t.Fatalf("expected ambiguity error, got %v", err)
	}
	if _, err := chrome(context.Background(), []any{"use_profile", "工作 · aaa1"}); err != nil {
		t.Fatalf("disambiguated displayLabel should match: %v", err)
	}

	// chrome('screenshot') 应转为图片附件，不把 base64 文本返回给模型。
	service.sessions["s1"] = browserSession{
		instance:     "aaa1-work",
		activeTabRef: "ref-1",
		tabs:         map[string]browserTab{"ref-1": {id: 1, ref: "ref-1"}},
	}
	// 用带回执的连接替换 aaa1-work 以模拟 screenshot 响应。
	var clientID uint64
	clientID, _ = service.Attach(Handshake{Instance: "aaa1-work", Generation: "generation-aaa1-work", Label: "工作"}, func(_ context.Context, payload any) error {
		cmd := payload.(map[string]any)
		go service.Resolve(clientID, cmd["id"].(string), map[string]any{"data": "PNGDATA", "mime_type": "image/png", "tab_id": float64(1)}, "")
		return nil
	}, nil)
	shot, err := chrome(context.Background(), []any{"screenshot", map[string]any{"full_page": true}})
	if err != nil {
		t.Fatalf("chrome screenshot failed: %v", err)
	}
	if shot.MutatesPage || len(shot.Attachments) != 1 || shot.Attachments[0].Data != "PNGDATA" {
		t.Fatalf("expected attached image: %#v", shot)
	}
	if _, leaked := shot.Value.(map[string]any)["data"]; leaked {
		t.Fatalf("base64 data should not remain in JS value: %#v", shot.Value)
	}
}

func TestSplitBinaryMovesPDFOutOfJSValue(t *testing.T) {
	value, attachments := splitBinary(map[string]any{"data": "JVBER", "mime_type": "application/pdf", "file_name": "a.pdf"})
	summary := value.(map[string]any)
	if _, leaked := summary["data"]; leaked || summary["attached"] != true {
		t.Fatalf("summary = %#v", summary)
	}
	if len(attachments) != 1 || attachments[0].Name != "a.pdf" || attachments[0].MimeType != "application/pdf" {
		t.Fatalf("attachments = %#v", attachments)
	}
	if value, attachments := splitBinary(map[string]any{"tabs": []any{}}); attachments != nil || value.(map[string]any)["tabs"] == nil {
		t.Fatal("plain results must pass through unchanged")
	}
}

// 会话在工作配置里有标签、用户随后聚焦到个人配置；工作配置的扩展重启或标签被关光后，会话仍回到工作配置。
func TestSessionKeepsProfileAfterRestartOrClosingAllTabs(t *testing.T) {
	service := NewService()
	workID, workCommands := attach(t, service, "work", "工作")
	homeID, _ := attach(t, service, "home", "个人")
	service.ObserveEvent(workID, "focus", nil)
	if _, _, err := call(t, service, workID, workCommands, "s", "navigate", map[string]any{"url": "https://a.test"},
		map[string]any{"tab_id": float64(1), "tab_ref": "w-1", "owned": true}); err != nil {
		t.Fatal(err)
	}
	service.ObserveEvent(homeID, "focus", nil)

	restartedCommands := make(chan map[string]any, 8)
	restartedID, detach := service.Attach(Handshake{Instance: "work", Generation: "restarted", Label: "工作"}, func(_ context.Context, payload any) error {
		restartedCommands <- payload.(map[string]any)
		return nil
	}, nil)
	t.Cleanup(detach)
	if _, ok := service.sessions["s"]; ok {
		t.Fatal("扩展重启后旧标签引用应失效")
	}
	if command, _, err := call(t, service, restartedID, restartedCommands, "s", "navigate", map[string]any{"url": "https://b.test"},
		map[string]any{"tab_id": float64(5), "tab_ref": "w-5", "owned": true}); err != nil || command == nil {
		t.Fatalf("重启后应仍路由到工作配置: %v", err)
	}

	if !service.ObserveEvent(restartedID, "tab_removed", map[string]any{"session": "s", "tab_ref": "w-5"}) {
		t.Fatal("tab_removed rejected")
	}
	if _, ok := service.sessions["s"]; ok {
		t.Fatal("标签关光后会话标签状态应清空")
	}
	if command, _, err := call(t, service, restartedID, restartedCommands, "s", "navigate", map[string]any{"url": "https://c.test"},
		map[string]any{"tab_id": float64(6), "tab_ref": "w-6", "owned": true}); err != nil || command == nil {
		t.Fatalf("标签关光后应仍路由到工作配置: %v", err)
	}
}
