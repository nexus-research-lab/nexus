# AGENTS.md

`nexus` — multi-agent desktop/web app (Go backend + React web). Product contracts live in `docs/specs/` (see `docs/README.md`); never append product behavior details here.

## Irreducible Rules & Judgment Calls

- **Validation budget**: Run targeted package tests or `make check-go` / `make check-web` plus targeted `pnpm --dir web test <path>`. Do **not** run `go test ./...`, `make check-go-full`, or `make check-web-full` by default—only for releases, shared protocol/infra changes, or when explicitly requested. (See `makefile` for full target list.)
- **Automated gates** (do not duplicate in prose):
  - Backend: `scripts/check-architecture` (import layering, `textutil` copies, no closed-source SDK, `*sql.Tx` commit ownership, no `testing` in prod, `SQLDialect` centralization) and `make check-normalization` (`tools/trimcheck` single-entry `strings.TrimSpace`).
  - Frontend: `web/eslint.config.mjs` + `web/scripts/*.test.mjs` (`nexus/*` rules, `no-alert`, token/focus/cycle/native-theme contracts).
- **Canonical state & migrations**: Startup reads/writes only the canonical `.nexus` layout. Historical layouts migrate via versioned, retryable `internal/migration` supporting direct multi-version jumps, with no legacy fallback reads.
- **Host file boundary**: Host operations on workspace, transcript, artifact, user Skill, or Room state must use `internal/infra/confinedfs`.
- **Backend design judgment**:
  - `app` wires routes and lifecycle only—no business rules.
  - Split long flows into private stage functions passing semantic structs; keep one projection entry per product semantic; coalesce scattered domain logic rather than adding thin pass-through wrappers.
  - DM is a kind of Room: shared stages live once in `internal/service/runtimehost`; Room only injects multi-member slots and public/private policy.
- **Failure & side-effect discipline**: Mutations are proven only by transaction, revision, durable ACK, or domain receipt. On disconnect/timeout, enter `unknown` and reconcile first—never auto-replay side effects (see `docs/specs/failure-recovery-spec.md`).
- **Testing & hygiene**: Test uncovered observable behavior branches, never source-regex or cosmetic assertions. Use English commit messages with an emoji prefix (e.g. `:sparkles: ...`) and reflect user-visible changes in `CHANGELOG.md`.
