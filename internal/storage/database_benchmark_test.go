// INPUT: Temporary file-backed SQLite databases opened via storage.OpenDB and storage.OpenMigrationDB.
// OUTPUT: Reproducible write-transaction, cold-start migration, and point-read latency benchmarks across DELETE+FULL, WAL+FULL, and default WAL+NORMAL.
// POS: Storage SQLite durability/journal-mode benchmark suite; uses only temporary databases.
package storage_test

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/storage"
	"github.com/pressly/goose/v3"
)

type sqliteBenchmarkMode struct {
	name   string
	suffix string
}

var sqliteBenchmarkModes = []sqliteBenchmarkMode{
	{name: "delete_full", suffix: "?_pragma=journal_mode(DELETE)&_pragma=synchronous(FULL)"},
	{name: "wal_full", suffix: "?_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)"},
	{name: "wal_normal", suffix: ""},
}

func BenchmarkSQLiteWriteTransaction(b *testing.B) {
	for _, mode := range sqliteBenchmarkModes {
		b.Run(mode.name, func(b *testing.B) {
			cfg := config.Config{
				DatabaseDriver: "sqlite",
				DatabaseURL:    filepath.Join(b.TempDir(), "bench.db") + mode.suffix,
			}
			db, err := storage.OpenDB(cfg)
			if err != nil {
				b.Fatal(err)
			}
			b.Cleanup(func() { _ = db.Close() })

			if _, err := db.Exec(`CREATE TABLE bench_events (id INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL)`); err != nil {
				b.Fatal(err)
			}

			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				tx, err := db.BeginTx(b.Context(), nil)
				if err != nil {
					b.Fatal(err)
				}
				if _, err := tx.Exec(`INSERT INTO bench_events (payload) VALUES (?)`, fmt.Sprintf("event-%d", i)); err != nil {
					_ = tx.Rollback()
					b.Fatal(err)
				}
				if err := tx.Commit(); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

func BenchmarkSQLiteWriteBurst100(b *testing.B) {
	for _, mode := range sqliteBenchmarkModes {
		b.Run(mode.name, func(b *testing.B) {
			cfg := config.Config{
				DatabaseDriver: "sqlite",
				DatabaseURL:    filepath.Join(b.TempDir(), "bench_burst.db") + mode.suffix,
			}
			db, err := storage.OpenDB(cfg)
			if err != nil {
				b.Fatal(err)
			}
			b.Cleanup(func() { _ = db.Close() })

			if _, err := db.Exec(`CREATE TABLE bench_events (id INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL)`); err != nil {
				b.Fatal(err)
			}

			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				for j := 0; j < 100; j++ {
					tx, err := db.BeginTx(b.Context(), nil)
					if err != nil {
						b.Fatal(err)
					}
					if _, err := tx.Exec(`INSERT INTO bench_events (payload) VALUES (?)`, "payload"); err != nil {
						_ = tx.Rollback()
						b.Fatal(err)
					}
					if err := tx.Commit(); err != nil {
						b.Fatal(err)
					}
				}
			}
		})
	}
}

func BenchmarkSQLiteColdStartMigrations(b *testing.B) {
	migrationsFS := os.DirFS(filepath.Join("..", "..", "db", "migrations", "sqlite"))
	for _, mode := range sqliteBenchmarkModes {
		b.Run(mode.name, func(b *testing.B) {
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				b.StopTimer()
				cfg := config.Config{
					DatabaseDriver: "sqlite",
					DatabaseURL:    filepath.Join(b.TempDir(), fmt.Sprintf("cold-%d.db", i)) + mode.suffix,
				}
				b.StartTimer()

				db, err := storage.OpenMigrationDB(cfg)
				if err != nil {
					b.Fatal(err)
				}
				provider, err := goose.NewProvider(goose.DialectSQLite3, db, migrationsFS)
				if err != nil {
					_ = db.Close()
					b.Fatal(err)
				}
				if _, err := provider.Up(b.Context()); err != nil {
					_ = db.Close()
					b.Fatal(err)
				}
				if err := db.Close(); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

func BenchmarkSQLitePointRead(b *testing.B) {
	for _, mode := range sqliteBenchmarkModes {
		b.Run(mode.name, func(b *testing.B) {
			cfg := config.Config{
				DatabaseDriver: "sqlite",
				DatabaseURL:    filepath.Join(b.TempDir(), "bench_read.db") + mode.suffix,
			}
			db, err := storage.OpenDB(cfg)
			if err != nil {
				b.Fatal(err)
			}
			b.Cleanup(func() { _ = db.Close() })

			if _, err := db.Exec(`CREATE TABLE bench_items (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)`); err != nil {
				b.Fatal(err)
			}
			tx, err := db.BeginTx(b.Context(), nil)
			if err != nil {
				b.Fatal(err)
			}
			for i := 0; i < 1000; i++ {
				if _, err := tx.Exec(`INSERT INTO bench_items (id, payload) VALUES (?, ?)`, i, fmt.Sprintf("item-%d", i)); err != nil {
					_ = tx.Rollback()
					b.Fatal(err)
				}
			}
			if err := tx.Commit(); err != nil {
				b.Fatal(err)
			}

			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				var payload string
				if err := db.QueryRowContext(b.Context(), `SELECT payload FROM bench_items WHERE id = ?`, i%1000).Scan(&payload); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}
