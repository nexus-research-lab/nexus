# Frontend Agent Entry

Read the owning module before changing code. Canonical visual and engineering contracts:
- [Visual design system](../design.md)
- [Engineering contract](../docs/specs/frontend-engineering-spec.md)

## Irreducible Rules

- **Validation budget**: Run `pnpm run check` (`make check-web`) plus targeted `pnpm test <file-or-dir>`. Do **not** run full `pnpm test` or `pnpm run check:full` (`make check-web-full`) for routine edits; reserve `check:full` for CI, releases, or build/test-config changes.
- **Automated gates** (enforced by ESLint & `pnpm run test:contracts`): layer dependency direction, zero module cycles, no `CLAUDE.md`/`AGENTS.md` or doc-only `export {}` `index.ts` under `src/`, `no-alert`, no arbitrary shadows/z-index/hardcoded motion durations/raw hex Tailwind colors in features/pages, no primitive internal-style imports, no native form inputs in `features/settings/`, no `react` in `*/api/*`, no `fs`/`vite`/`typescript` or internal `data-recovery-*`/`data-resource-state-*` selectors in unit tests, text-field focus contract, CSS token & Windows theme parity.
- **Behavioral tests**: Assert user-observable behavior, network/WS calls, and accessible state—never decorative classes or internal structure. Test once at the owning module and extend an existing test before adding a new fixture.
- **Honest scope**: Report remaining migration debt clearly; never claim untested macOS/Windows native-host behavior.
