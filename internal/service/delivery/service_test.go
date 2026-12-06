package delivery

import (
	"context"
	"database/sql"
	"fmt"
	"testing"
	"time"

	"github.com/nexus-research-lab/nexus/internal/handler/handlertest"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	deliverystore "github.com/nexus-research-lab/nexus/internal/storage/delivery"
	_ "modernc.org/sqlite"
)

type fakeMainAgents struct{ agent *protocol.Agent }

func (f fakeMainAgents) GetDefaultAgent(context.Context) (*protocol.Agent, error) {
	return f.agent, nil
}

type fakeProjects struct {
	byID map[string]protocol.ProjectView
}

func (f fakeProjects) Get(_ context.Context, projectID string) (protocol.ProjectView, error) {
	return f.byID[projectID], nil
}

type fakeThreads struct {
	byProject map[string][]protocol.ThreadView
}

func (f fakeThreads) List(_ context.Context, _ string, scope protocol.ThreadScope) ([]protocol.ThreadView, error) {
	return f.byProject[scope.ProjectID], nil
}

func TestListProjectFiltersCoordinatorAndProjectThreads(t *testing.T) {
	cfg := handlertest.NewConfig(t)
	handlertest.MigrateSQLite(t, cfg.DatabaseURL)
	db, err := sql.Open("sqlite", cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	svc := NewService(deliverystore.NewRepository(cfg, db))
	now := time.Date(2026, 12, 6, 10, 0, 0, 0, time.UTC)
	svc.now = func() time.Time {
		now = now.Add(time.Second)
		return now
	}
	svc.SetMainWindow(
		fakeMainAgents{agent: &protocol.Agent{AgentID: "main"}},
		nil,
		fakeThreads{byProject: map[string][]protocol.ThreadView{
			"proj-1": {{ThreadID: "thr-1", Title: "画图", SessionKey: "agent:main:ws:dm:tconv_1"}},
		}},
	)
	svc.SetProjects(fakeProjects{byID: map[string]protocol.ProjectView{
		"proj-1": {ProjectID: "proj-1", CoordinatorSessionKey: "agent:main:ws:dm:pconv_1"},
	}})

	ctx := context.Background()
	// 主窗口交付不应混入项目产出列表。
	svc.RecordDeliveries(ctx, "owner-1", "main", "agent:main:ws:dm:main", "r0", []string{"main-only.html"})
	svc.RecordDeliveries(ctx, "owner-1", "main", "agent:main:ws:dm:pconv_1", "r1", []string{"output/a.html"})
	svc.RecordDeliveries(ctx, "owner-1", "main", "agent:main:ws:dm:tconv_1", "r2", []string{"output/b.html", "output/a.html"})

	views, err := svc.ListProject(ctx, "owner-1", "proj-1")
	if err != nil {
		t.Fatalf("ListProject failed: %v", err)
	}
	if len(views) != 2 {
		t.Fatalf("len(views) = %d, want 2 (%+v)", len(views), views)
	}
	if views[0].Path != "output/b.html" && views[0].Path != "output/a.html" {
		t.Fatalf("unexpected views: %+v", views)
	}
	for _, view := range views {
		if view.Path == "main-only.html" {
			t.Fatalf("main window delivery leaked into project deliverables: %+v", views)
		}
		if view.Path == "output/b.html" && (view.ThreadID != "thr-1" || view.ThreadTitle != "画图") {
			t.Fatalf("expected thread provenance on output/b.html: %+v", view)
		}
	}
}

func TestListProjectIsNotCrowdedOutByOtherScopes(t *testing.T) {
	cfg := handlertest.NewConfig(t)
	handlertest.MigrateSQLite(t, cfg.DatabaseURL)
	db, err := sql.Open("sqlite", cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	svc := NewService(deliverystore.NewRepository(cfg, db))
	now := time.Date(2026, 12, 6, 10, 0, 0, 0, time.UTC)
	svc.now = func() time.Time {
		now = now.Add(time.Second)
		return now
	}
	svc.SetMainWindow(fakeMainAgents{agent: &protocol.Agent{AgentID: "main"}}, nil, fakeThreads{})
	svc.SetProjects(fakeProjects{byID: map[string]protocol.ProjectView{
		"proj-1": {ProjectID: "proj-1", CoordinatorSessionKey: "agent:main:ws:dm:pconv_1"},
	}})

	ctx := context.Background()
	svc.RecordDeliveries(ctx, "owner-1", "main", "agent:main:ws:dm:pconv_1", "r-project", []string{"output/report.html"})
	// 主窗口与其他项目共用主智能体；之后的大量交付不应把本项目的记录挤出扫描窗口。
	others := make([]string, 0, listScanLimit+10)
	for index := 0; index < listScanLimit+10; index++ {
		others = append(others, fmt.Sprintf("other/%03d.md", index))
	}
	svc.RecordDeliveries(ctx, "owner-1", "main", "agent:main:ws:dm:pconv_other", "r-other", others)

	views, err := svc.ListProject(ctx, "owner-1", "proj-1")
	if err != nil {
		t.Fatalf("ListProject failed: %v", err)
	}
	if len(views) != 1 || views[0].Path != "output/report.html" {
		t.Fatalf("project deliverables crowded out: %+v", views)
	}
}
