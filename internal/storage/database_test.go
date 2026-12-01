package storage

import (
	"net/url"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/nexus-research-lab/nexus/internal/config"
)

func TestSQLiteConnectionDSNDefaultsPragmasAndKeepsExplicitValues(t *testing.T) {
	pragmasOf := func(dsn string) []string {
		_, query, _ := strings.Cut(dsn, "?")
		values, err := url.ParseQuery(query)
		if err != nil {
			t.Fatal(err)
		}
		return values["_pragma"]
	}

	defaulted, applyDefaultWAL, err := sqliteConnectionDSN("nexus.db", true)
	if err != nil {
		t.Fatal(err)
	}
	if !applyDefaultWAL {
		t.Fatalf("expected applyDefaultWAL=true for default DSN: %s", defaulted)
	}
	defaultPragmas := pragmasOf(defaulted)
	for _, want := range []string{"busy_timeout(5000)", "foreign_keys(1)", sqliteDefaultSynchronous, sqliteDefaultCacheSize} {
		if !slices.Contains(defaultPragmas, want) {
			t.Fatalf("default pragma %q missing: %v", want, defaultPragmas)
		}
	}

	explicit, explicitApplyWAL, err := sqliteConnectionDSN("nexus.db?_pragma=journal_mode(DELETE)&_pragma=synchronous(FULL)&_pragma=cache_size(-1000)", true)
	if err != nil {
		t.Fatal(err)
	}
	if explicitApplyWAL {
		t.Fatalf("expected applyDefaultWAL=false when journal_mode is explicit: %s", explicit)
	}
	explicitPragmas := pragmasOf(explicit)
	for _, forbidden := range []string{sqliteDefaultSynchronous, sqliteDefaultCacheSize} {
		if slices.Contains(explicitPragmas, forbidden) {
			t.Fatalf("default pragma %q must not override explicit value: %v", forbidden, explicitPragmas)
		}
	}
	for _, kept := range []string{"journal_mode(DELETE)", "synchronous(FULL)", "cache_size(-1000)"} {
		if !slices.Contains(explicitPragmas, kept) {
			t.Fatalf("explicit pragma %q missing: %v", kept, explicitPragmas)
		}
	}

	qualified, qualifiedApplyWAL, err := sqliteConnectionDSN("nexus.db?_pragma=main.journal_mode(DELETE)&_pragma=main.synchronous(FULL)", true)
	if err != nil {
		t.Fatal(err)
	}
	if qualifiedApplyWAL {
		t.Fatalf("expected applyDefaultWAL=false when main.journal_mode is explicit: %s", qualified)
	}
	if slices.Contains(pragmasOf(qualified), sqliteDefaultSynchronous) {
		t.Fatalf("default synchronous must not override main.synchronous: %v", pragmasOf(qualified))
	}
}

func TestOpenDBAppliesWALAndSynchronousNormal(t *testing.T) {
	cfg := config.Config{
		DatabaseDriver: "sqlite",
		DatabaseURL:    filepath.Join(t.TempDir(), "nexus.db"),
	}
	db, err := OpenDB(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()

	var journalMode string
	if err := db.QueryRow("PRAGMA journal_mode").Scan(&journalMode); err != nil {
		t.Fatal(err)
	}
	if !strings.EqualFold(journalMode, "wal") {
		t.Fatalf("journal_mode = %q, want wal", journalMode)
	}

	var synchronous int
	if err := db.QueryRow("PRAGMA synchronous").Scan(&synchronous); err != nil {
		t.Fatal(err)
	}
	// SQLite PRAGMA synchronous: 0=OFF, 1=NORMAL, 2=FULL, 3=EXTRA.
	if synchronous != 1 {
		t.Fatalf("synchronous = %d, want 1 (NORMAL)", synchronous)
	}
}

func TestOpenDBSupportsInMemorySQLiteWithWALDefault(t *testing.T) {
	db, err := OpenDB(config.Config{
		DatabaseDriver: "sqlite",
		DatabaseURL:    ":memory:",
	})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()

	var synchronous int
	if err := db.QueryRow("PRAGMA synchronous").Scan(&synchronous); err != nil {
		t.Fatal(err)
	}
	if synchronous != 1 {
		t.Fatalf("synchronous = %d, want 1 (NORMAL)", synchronous)
	}
}

func TestOpenDBAppliesCreationPragmasBeforeDefaultWAL(t *testing.T) {
	t.Run("page_size", func(t *testing.T) {
		cfg := config.Config{
			DatabaseDriver: "sqlite",
			DatabaseURL:    filepath.Join(t.TempDir(), "page_size.db") + "?_pragma=page_size(8192)",
		}
		db, err := OpenDB(cfg)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = db.Close() }()

		var pageSize int
		if err := db.QueryRow("PRAGMA page_size").Scan(&pageSize); err != nil {
			t.Fatal(err)
		}
		if pageSize != 8192 {
			t.Fatalf("page_size = %d, want 8192", pageSize)
		}
		var journalMode string
		if err := db.QueryRow("PRAGMA journal_mode").Scan(&journalMode); err != nil {
			t.Fatal(err)
		}
		if !strings.EqualFold(journalMode, "wal") {
			t.Fatalf("journal_mode = %q, want wal", journalMode)
		}
	})

	t.Run("auto_vacuum", func(t *testing.T) {
		cfg := config.Config{
			DatabaseDriver: "sqlite",
			DatabaseURL:    filepath.Join(t.TempDir(), "auto_vacuum.db") + "?_pragma=auto_vacuum(INCREMENTAL)",
		}
		db, err := OpenDB(cfg)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = db.Close() }()

		var autoVacuum int
		if err := db.QueryRow("PRAGMA auto_vacuum").Scan(&autoVacuum); err != nil {
			t.Fatal(err)
		}
		// SQLite PRAGMA auto_vacuum: 0=NONE, 1=FULL, 2=INCREMENTAL.
		if autoVacuum != 2 {
			t.Fatalf("auto_vacuum = %d, want 2 (INCREMENTAL)", autoVacuum)
		}
		var journalMode string
		if err := db.QueryRow("PRAGMA journal_mode").Scan(&journalMode); err != nil {
			t.Fatal(err)
		}
		if !strings.EqualFold(journalMode, "wal") {
			t.Fatalf("journal_mode = %q, want wal", journalMode)
		}
	})
}
