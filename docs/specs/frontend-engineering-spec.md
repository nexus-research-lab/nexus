# Frontend Engineering Contract

Static rules—layer dependency direction (`entries → app → pages → widgets → features → entities → shared`), zero module cycles, `INPUT/OUTPUT/POS` file contracts, directory `index.ts` L2 headers, `no-alert`, semantic style ownership (no arbitrary shadows, numeric z-index, hardcoded Tailwind motion durations, or raw hex colors), no primitive internal-style imports, no native inputs in `features/settings/`, no `react` in `*/api/*`, no `export *`, no `utils/helpers/common` catch-all files, no `fs`/`vite`/`typescript` in tests, `ui-gallery` production exclusion, text-field focus neutrality, CSS token resolution, and Windows theme parity—are enforced mechanically by `web/eslint.config.mjs` and `web/scripts/*.test.mjs`.

This file records only irreducible engineering judgment calls.

## 1. Abstraction & Promotion (Rule of Three)

- **Layer hierarchy**: `token → recipe → primitive (single control) → pattern (multi-control coordination) → domain widget`.
- **Promotion threshold**:
  1. First use stays local inside the owning feature.
  2. Second use compares structure/a11y before duplicating.
  3. Third use—or any global accessibility/keyboard/overlay invariant—promotes to `shared/ui/`.
- Never add single-consumer wrapper components or compatibility token aliases; update callers directly.
- Promote geometry to a CSS token only when multiple pages must stay synchronized.
- Keep slices flat: don't create nested subdirectories for fewer than 3 files; separate pure `model/` logic (returns semantics, never CSS class strings) from React hooks and views.

## 2. Primitive & Style Boundaries

- Shared primitives expose semantic props (`tone`, `size`, `variant`), never styling escape hatches; callers pass `className` only for outer layout/spacing/width.
- Keep native `<button>` in features/pages only when the DOM hit area expresses custom canvas/graphic geometry—never use `<div role="button">` when a real button works, and never nest interactive controls.
- Use stable IDs (never array index) for editable draft rows; give multi-instance radio groups (e.g. permission cards) per-instance `name` attributes.
- Prefer CSS and container queries over `useMediaQuery` / JS resize listeners.
- When changing shared visuals or primitives, inspect all consumers across narrow/desktop widths, all three themes, keyboard focus, and overlay stacking.

## 3. Behavioral Testing & Migration Discipline

- Assert observable behavior (user interactions, ARIA/focus state, network/WS payloads)—never decorative CSS classes or internal implementation structure.
- Test each contract once at its owner; extend an existing suite before creating a new fixture.
- Use real Chromium (`pnpm run test:browser`) for Portal, scroll-anchoring, collision, and responsive layout verification; avoid brittle pixel-screenshot matrices.
- Unmigrated legacy code in `src/` is known debt, never a copyable precedent for new code.
- `ui-gallery.html` is a voluntary dev-only viewer; never turn it into a second component implementation or a required gate.
