package logx

import (
	"log/slog"
	"strings"
	"testing"
)

func TestStringifyValueTruncatesOversizedCompositeValues(t *testing.T) {
	items := make([]string, 0, 200)
	for i := 0; i < 200; i++ {
		items = append(items, "VERY_LONG_ENVIRONMENT_KEY_NAME")
	}
	got := stringifyValue(slog.AnyValue(items))
	if !strings.HasSuffix(got, "...(truncated)") {
		t.Fatalf("expected truncated suffix, got len=%d", len(got))
	}
	if len(got) > maxDefaultLogValueRunes+len("...(truncated)")+4 {
		t.Fatalf("truncated length = %d, exceeds bound", len(got))
	}

	plain := strings.Repeat("a", maxDefaultLogValueRunes+100)
	if gotString := stringifyValue(slog.StringValue(plain)); gotString != plain {
		t.Fatalf("explicit string values should not be altered by composite truncation")
	}
}
