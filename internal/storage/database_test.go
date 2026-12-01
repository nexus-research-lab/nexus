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

	defaulted, err := sqliteConnectionDSN("nexus.db", true)
	if err != nil {
		t.Fatal(err)
	}
	defaultPragmas := pragmasOf(defaulted)
	for _, want := range []string{"busy_timeout(5000)", "foreign_keys(1)", sqliteDefaultJournalMode, sqliteDefaultSynchronous, sqliteDefaultCacheSize} {
		if !slices.Contains(defaultPragmas, want) {
			t.Fatalf("default pragma %q missing: %v", want, defaultPragmas)
		}
	}
	if slices.Index(defaultPragmas, "busy_timeout(5000)") >= slices.Index(defaultPragmas, sqliteDefaultJournalMode) {
		t.Fatalf("busy_timeout must precede journal_mode: %v", defaultPragmas)
	}

	explicit, err := sqliteConnectionDSN("nexus.db?_pragma=journal_mode(DELETE)&_pragma=synchronous(FULL)&_pragma=cache_size(-1000)", true)
	if err != nil {
		t.Fatal(err)
	}
	explicitPragmas := pragmasOf(explicit)
	for _, forbidden := range []string{sqliteDefaultJournalMode, sqliteDefaultSynchronous, sqliteDefaultCacheSize} {
		if slices.Contains(explicitPragmas, forbidden) {
			t.Fatalf("default pragma %q must not override explicit value: %v", forbidden, explicitPragmas)
		}
	}
	for _, kept := range []string{"journal_mode(DELETE)", "synchronous(FULL)", "cache_size(-1000)"} {
		if !slices.Contains(explicitPragmas, kept) {
			t.Fatalf("explicit pragma %q missing: %v", kept, explicitPragmas)
		}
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
