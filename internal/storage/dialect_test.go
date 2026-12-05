package storage

import "testing"

func TestSQLDialectRebind(t *testing.T) {
	pg := NewSQLDialect("postgres")
	sqlite := NewSQLDialect("sqlite")

	cases := []struct {
		name   string
		query  string
		wantPG string
	}{
		{
			name:   "basic placeholders",
			query:  "SELECT * FROM t WHERE a = ? AND b = ? LIMIT ?",
			wantPG: "SELECT * FROM t WHERE a = $1 AND b = $2 LIMIT $3",
		},
		{
			name:   "ignores single-quoted literals and escaped quotes",
			query:  "SELECT '?' AS q, 'it''s ?' AS q2 FROM t WHERE a = ? AND b = 'hello?' AND c = ?",
			wantPG: "SELECT '?' AS q, 'it''s ?' AS q2 FROM t WHERE a = $1 AND b = 'hello?' AND c = $2",
		},
		{
			name:   "ignores double-quoted identifiers and comments",
			query:  `SELECT "col?" FROM t -- comment with ?` + "\n" + `/* block ? comment */ WHERE a = ? AND b = ?`,
			wantPG: `SELECT "col?" FROM t -- comment with ?` + "\n" + `/* block ? comment */ WHERE a = $1 AND b = $2`,
		},
		{
			name:   "json placeholder integration",
			query:  "INSERT INTO t (id, payload, created_at) VALUES (?, " + pg.JSONPlaceholder() + ", ?)",
			wantPG: "INSERT INTO t (id, payload, created_at) VALUES ($1, $2::json, $3)",
		},
		{
			name:   "placeholders helper",
			query:  "INSERT INTO t VALUES (" + Placeholders(4) + ")",
			wantPG: "INSERT INTO t VALUES ($1,$2,$3,$4)",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := pg.Rebind(tc.query); got != tc.wantPG {
				t.Fatalf("pg.Rebind() =\n%s\nwant:\n%s", got, tc.wantPG)
			}
			if got := sqlite.Rebind(tc.query); got != tc.query {
				t.Fatalf("sqlite.Rebind() modified query: %s", got)
			}
		})
	}

	if got := sqlite.JSONPlaceholder(); got != "json(?)" {
		t.Fatalf("sqlite.JSONPlaceholder() = %q, want json(?)", got)
	}
	if got := pg.Rebind("WHERE id IN (" + pg.JSONTextSetExpr() + ") AND x = ?"); got != "WHERE id IN (SELECT jsonb_array_elements_text($1::jsonb)) AND x = $2" {
		t.Fatalf("pg JSONTextSetExpr rebind = %q", got)
	}
	if got := sqlite.Rebind("WHERE id IN (" + sqlite.JSONTextSetExpr() + ") AND x = ?"); got != "WHERE id IN (SELECT value FROM json_each(?)) AND x = ?" {
		t.Fatalf("sqlite JSONTextSetExpr rebind = %q", got)
	}
}
