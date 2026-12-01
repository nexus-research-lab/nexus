package workspace

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

func seedBenchSessions(tb testing.TB, count int) (*SessionFileStore, string) {
	tb.Helper()
	storeRoot := tb.TempDir()
	workspacePath := filepath.Join(storeRoot, "owner", "workspace", "agent")
	store := NewSessionFileStore(storeRoot)
	baseTime := time.Date(2026, 11, 30, 10, 0, 0, 0, time.UTC)
	for i := 0; i < count; i++ {
		ts := baseTime.Add(time.Duration(i) * time.Second)
		if _, err := store.UpsertSession(workspacePath, protocol.Session{
			SessionKey:   fmt.Sprintf("agent:main:ws:dm:bench-%03d", i),
			AgentID:      "main",
			ChannelType:  "websocket",
			ChatType:     "dm",
			Status:       "active",
			Title:        fmt.Sprintf("Bench Session %03d", i),
			MessageCount: 12,
			CreatedAt:    ts,
			LastActivity: ts,
		}); err != nil {
			tb.Fatal(err)
		}
	}
	return store, workspacePath
}

func TestListSessionsMetaCacheReusesSnapshotAndInvalidates(t *testing.T) {
	storeRoot := t.TempDir()
	workspacePath := filepath.Join(storeRoot, "owner", "workspace", "agent")
	store := NewSessionFileStore(storeRoot)
	sessionKey := "agent:test:ws:dm:meta-cache"
	now := time.Now().UTC().Truncate(time.Second)

	created, err := store.UpsertSession(workspacePath, protocol.Session{
		SessionKey:   sessionKey,
		AgentID:      "test",
		ChannelType:  "websocket",
		ChatType:     "dm",
		Status:       "active",
		Title:        "Title A1",
		MessageCount: 1,
		Options:      map[string]any{"k": "v1"},
		CreatedAt:    now,
		LastActivity: now,
	})
	if err != nil {
		t.Fatal(err)
	}

	first, err := store.ListSessions(workspacePath)
	if err != nil {
		t.Fatal(err)
	}
	if len(first) != 1 || first[0].Title != "Title A1" {
		t.Fatalf("unexpected first list: %+v", first)
	}

	dirName := encodeSessionDirName(sessionKey)
	snapshots := loadSessionMetaSnapshots(workspacePath)
	cached, ok := snapshots[dirName]
	if !ok || len(cached.payload) == 0 {
		t.Fatalf("expected cached meta snapshot for %q after ListSessions, got map len=%d", dirName, len(snapshots))
	}

	// Mutating Options on a returned Session must not leak into subsequent cached reads,
	// and the second call must reuse the exact cached snapshot rather than re-reading from disk.
	first[0].Options["k"] = "mutated"
	second, err := store.ListSessions(workspacePath)
	if err != nil {
		t.Fatal(err)
	}
	if len(second) != 1 || second[0].Options["k"] != "v1" {
		t.Fatalf("cached decode leaked mutated Options map: %+v", second[0].Options)
	}
	afterSecond := loadSessionMetaSnapshots(workspacePath)[dirName]
	if len(afterSecond.payload) == 0 || &afterSecond.payload[0] != &cached.payload[0] || afterSecond.info != cached.info {
		t.Fatalf("expected second ListSessions to hit cache and reuse snapshot")
	}

	// Real UpsertSession (atomic write) must invalidate the cache.
	updated := *created
	updated.Title = "Title B2"
	if _, err := store.UpsertSession(workspacePath, updated); err != nil {
		t.Fatal(err)
	}
	third, err := store.ListSessions(workspacePath)
	if err != nil {
		t.Fatal(err)
	}
	if len(third) != 1 || third[0].Title != "Title B2" {
		t.Fatalf("expected UpsertSession to invalidate cache, got %+v", third)
	}

	// Atomic replacement with the exact same file size and preserved mtime must still invalidate via file identity.
	beforeReplace := loadSessionMetaSnapshots(workspacePath)[dirName]
	if beforeReplace.info == nil {
		t.Fatalf("expected cached snapshot before atomic replace")
	}
	metaPath := filepath.Join(workspacePath, ".agents", "sessions", dirName, "meta.json")
	origInfo := beforeReplace.info
	raw, err := os.ReadFile(metaPath)
	if err != nil {
		t.Fatal(err)
	}
	atomicPayload := make([]byte, len(raw))
	copy(atomicPayload, raw)
	if !replaceASCIIBytes(atomicPayload, "Title B2", "Title C3") {
		t.Fatalf("failed to find Title B2 in meta.json")
	}
	tmpPath := filepath.Join(filepath.Dir(metaPath), "meta.json.tmp")
	if err := os.WriteFile(tmpPath, atomicPayload, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(tmpPath, metaPath); err != nil {
		t.Fatal(err)
	}
	// Backdate mtime to match the previous snapshot so only file identity distinguishes the new file.
	if err := os.Chtimes(metaPath, origInfo.ModTime(), origInfo.ModTime()); err != nil {
		t.Fatal(err)
	}
	newInfo, err := os.Stat(metaPath)
	if err != nil {
		t.Fatal(err)
	}
	if newInfo.Size() != origInfo.Size() {
		t.Fatalf("test setup expected equal meta.json size, got %d vs %d", newInfo.Size(), origInfo.Size())
	}
	if newInfo.ModTime().UnixNano() != origInfo.ModTime().UnixNano() {
		t.Fatalf("test setup expected equal meta.json mtime, got %v vs %v", newInfo.ModTime(), origInfo.ModTime())
	}
	if os.SameFile(newInfo, origInfo) {
		t.Fatalf("test setup expected atomic rename to change file identity")
	}

	fourth, err := store.ListSessions(workspacePath)
	if err != nil {
		t.Fatal(err)
	}
	if len(fourth) != 1 || fourth[0].Title != "Title C3" {
		t.Fatalf("expected atomic replace with equal size+mtime to invalidate cache, got %+v", fourth)
	}

	// In-place overwrite (same file identity) with changed mtime must also invalidate.
	inPlacePayload := make([]byte, len(atomicPayload))
	copy(inPlacePayload, atomicPayload)
	if !replaceASCIIBytes(inPlacePayload, "Title C3", "Title D4") {
		t.Fatalf("failed to find Title C3 in meta.json")
	}
	f, err := os.OpenFile(metaPath, os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.Write(inPlacePayload); err != nil {
		_ = f.Close()
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	newerTime := origInfo.ModTime().Add(2 * time.Second)
	if err := os.Chtimes(metaPath, newerTime, newerTime); err != nil {
		t.Fatal(err)
	}

	fifth, err := store.ListSessions(workspacePath)
	if err != nil {
		t.Fatal(err)
	}
	if len(fifth) != 1 || fifth[0].Title != "Title D4" {
		t.Fatalf("expected in-place overwrite to invalidate cache, got %+v", fifth)
	}

	// Deleting a session must evict its snapshot on the next ListSessions.
	if deleted, err := store.DeleteSession(workspacePath, sessionKey); err != nil || !deleted {
		t.Fatalf("DeleteSession failed: deleted=%v err=%v", deleted, err)
	}
	sixth, err := store.ListSessions(workspacePath)
	if err != nil {
		t.Fatal(err)
	}
	if len(sixth) != 0 {
		t.Fatalf("expected 0 sessions after delete, got %d", len(sixth))
	}
	if remaining := loadSessionMetaSnapshots(workspacePath); len(remaining) != 0 {
		t.Fatalf("expected deleted session snapshot to be evicted, got %d entries", len(remaining))
	}
}

func replaceASCIIBytes(buf []byte, oldStr, newStr string) bool {
	if len(oldStr) != len(newStr) {
		return false
	}
	for i := 0; i+len(oldStr) <= len(buf); i++ {
		if string(buf[i:i+len(oldStr)]) == oldStr {
			copy(buf[i:], newStr)
			return true
		}
	}
	return false
}

func BenchmarkSessionFileStoreListSessions(b *testing.B) {
	for _, count := range []int{50, 200} {
		b.Run(fmt.Sprintf("warm_%d_sessions", count), func(b *testing.B) {
			store, workspacePath := seedBenchSessions(b, count)
			// Warm up the cache once before timing repeated calls.
			items, err := store.ListSessions(workspacePath)
			if err != nil || len(items) != count {
				b.Fatalf("warmup failed: len=%d err=%v", len(items), err)
			}
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				items, err := store.ListSessions(workspacePath)
				if err != nil || len(items) != count {
					b.Fatalf("ListSessions failed: len=%d err=%v", len(items), err)
				}
			}
		})
		b.Run(fmt.Sprintf("cold_%d_sessions", count), func(b *testing.B) {
			store, workspacePath := seedBenchSessions(b, count)
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				b.StopTimer()
				storeSessionMetaSnapshots(workspacePath, nil)
				b.StartTimer()
				items, err := store.ListSessions(workspacePath)
				if err != nil || len(items) != count {
					b.Fatalf("ListSessions failed: len=%d err=%v", len(items), err)
				}
			}
		})
	}
}
