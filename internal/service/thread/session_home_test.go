package thread

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
	threadstore "github.com/nexus-research-lab/nexus/internal/storage/thread"
	"github.com/pressly/goose/v3"
)

type stubCoordinatorProjects struct {
	byConversation map[string]string
	lookups        int
}

func (s *stubCoordinatorProjects) ThreadHost(context.Context, string, string) (ProjectHost, bool, error) {
	return ProjectHost{}, false, nil
}

func (s *stubCoordinatorProjects) CoordinatorProjectID(_ context.Context, _ string, conversationID string) (string, error) {
	s.lookups++
	return s.byConversation[conversationID], nil
}

func newSessionHomeTestService(t *testing.T) *Service {
	t.Helper()
	cfg := config.Config{DatabaseDriver: "sqlite", DatabaseURL: filepath.Join(t.TempDir(), "thread.db")}
	db, err := storage.OpenMigrationDB(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	provider, err := goose.NewProvider(goose.DialectSQLite3, db, os.DirFS(filepath.Join("..", "..", "..", "db", "migrations", "sqlite")))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = provider.Up(t.Context()); err != nil {
		t.Fatal(err)
	}
	return NewService(threadstore.NewRepository(cfg, db))
}

func TestSessionProjectIDResolvesProjectConversations(t *testing.T) {
	service := newSessionHomeTestService(t)
	projects := &stubCoordinatorProjects{byConversation: map[string]string{"pconv_a": "proj_a"}}
	service.projects = projects
	now := time.Now().UTC()
	for _, value := range []threadstore.Thread{
		{ThreadID: "thr_p", OwnerUserID: "owner", Scope: protocol.ProjectThreadScope("proj_a"), ConversationID: "tconv_p", Title: "p", State: protocol.ThreadOpen, CreatedBy: protocol.ThreadByUser, Task: "t", CreatedAt: now, UpdatedAt: now},
		{ThreadID: "thr_m", OwnerUserID: "owner", Scope: protocol.MainThreadScope(), ConversationID: "tconv_m", Title: "m", State: protocol.ThreadOpen, CreatedBy: protocol.ThreadByUser, Task: "t", CreatedAt: now, UpdatedAt: now},
	} {
		if err := service.repo.Create(t.Context(), value); err != nil {
			t.Fatal(err)
		}
	}
	key := func(conversationID string) string {
		return protocol.BuildRoomAgentSessionKey(conversationID, "nexus", protocol.RoomTypeDM)
	}
	cases := map[string]string{
		key("pconv_a"):       "proj_a",
		key("pconv_missing"): "",
		key("tconv_p"):       "proj_a",
		key("tconv_m"):       "",
		key("tconv_missing"): "",
		key("conv_main"):     "",
		protocol.BuildRoomAgentSessionKey("pconv_a", "nexus", "group"): "",
	}
	for sessionKey, want := range cases {
		got, err := service.SessionProjectID("owner", sessionKey)
		if err != nil || got != want {
			t.Fatalf("SessionProjectID(%q) = %q, %v; want %q", sessionKey, got, err, want)
		}
	}
	lookups := projects.lookups
	if got, err := service.SessionProjectID("owner", key("pconv_a")); err != nil || got != "proj_a" || projects.lookups != lookups {
		t.Fatalf("resolved coordinator must be cached: %q %v lookups=%d->%d", got, err, lookups, projects.lookups)
	}
	if got, err := service.SessionProjectID("other", key("tconv_p")); err != nil || got != "" {
		t.Fatalf("thread of another owner resolved: %q %v", got, err)
	}

	service.projects = nil
	if _, err := service.SessionProjectID("owner", key("pconv_new")); !errors.Is(err, errProjectsUnavailable) {
		t.Fatalf("unwired projects must fail closed: %v", err)
	}
}
