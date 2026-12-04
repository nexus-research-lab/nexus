# Internal Boundaries

Static import layering, `textutil` copy bans, `*sql.Tx` commit ownership, `SQLDialect` centralization, no-`testing`-in-prod, no closed-source SDK imports, and single-entry `strings.TrimSpace` are enforced mechanically by `scripts/check-architecture` and `make check-normalization` (`tools/trimcheck`). Package maps live in each Go package's `doc.go`.

## Irreducible Ownership Decisions

- **MCP server identity**:
  - All host-owned model tools register under the single `nexus` MCP server (`internal/mcp/`). Never write temporary JSON files for model control.
  - Third-party MCP servers keep their own server identity and never get generic proxy REST endpoints.
  - Do not expose `manager` or `configuration` MCP servers; `internal/mcp/command/computer` consumes only a narrow `Service` interface from `service/computeruse`.
- **Shared DM/Room host**: Both `service/dm.Service` and `service/room/realtime.Service` embed `service/runtimehost.Host` so shared turn/runtime stages exist once (non-reversal enforced by `scripts/check-architecture`).
- **Session deletion & history projection**:
  - Cross-table session deletion runs inside a single caller-owned `*sql.Tx`; SQL stays in domain repositories (enforced by `checkTxOwnershipFile`).
  - Keep a single canonical history projection path; do not reintroduce parallel projection stacks.
