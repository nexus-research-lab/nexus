# Test System

Incremental Go selection (`scripts/check-go-scope`), `make` targets (`makefile`), and CI sharding (`.github/workflows/{backend,frontend}-check.yml`) are self-documenting in code. This file records only non-obvious testing policy and operator recipes.

## Testing Philosophy

- Test observable behavior (state transitions, protocol/wire contracts, network requests, layout/scroll/focus/ARIA).
- Static architecture and token rules belong in `scripts/check-architecture`, ESLint, or `web/scripts/*.test.mjs`—never in unit tests reading source files or asserting decorative Tailwind classes.
- Keep daily validation targeted (`make check-go`, `make check-web`, `pnpm --dir web test <path>`); reserve `make check-go-full` and `make check-web-full` for CI, releases, or shared infra/protocol changes.

## Local Dual-Driver Postgres Testing

Never point `NEXUS_TEST_POSTGRES_URL` at an installed production/desktop database. Spin up an isolated temp cluster:

```bash
PGDATA=$(mktemp -d)
initdb -D "$PGDATA" -U postgres -A trust
pg_ctl -D "$PGDATA" -o "-p 55432 -k $PGDATA" -l "$PGDATA/pg.log" start
createdb -h 127.0.0.1 -p 55432 -U postgres nexus_test
NEXUS_TEST_POSTGRES_URL="postgres://postgres@127.0.0.1:55432/nexus_test?sslmode=disable" go test ./internal/storage/... ./cmd/nexus-server -run TestPreviousReleaseDatabaseUpgrade
```

## Real-Browser Smoke

```bash
pnpm --dir web exec playwright install chromium
pnpm --dir web run build
NEXUS_RUN_BROWSER_SMOKE=1 go test -v ./internal/app/server -run TestBrowserSmoke
```

`TestBrowserSmoke` validates real HTTP/WS + built static bundle + Chromium flows; it does not replace macOS/Windows desktop shell QA.

## WorkGraph Benchmark & Diagnostics Caveats

- Run long-history read projections with `go test -timeout 45s ./internal/storage -run TestWorkGraphReadProjectionIntegration` or `-bench BenchmarkWorkGraphRuntimeRead`.
- Command-call diagnostic aggregation lives in `scripts/workgraph-command-report` (`LOG_FORMAT=json`); report scenario parameters, sample counts, and caveats alongside any benchmark numbers.
