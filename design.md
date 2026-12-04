# Nexus Visual & Interaction Design System

Token definitions live in `web/src/styles/theme-tokens.css` and `web/src/styles/theme-recipes.css` (parity with Windows `NexusNativeTheme.cs` is contract-tested). Text-field focus neutrality, token resolution, arbitrary shadow/z-index/duration/raw-hex bans, and native-dialog bans are mechanically enforced by ESLint and `web/scripts/*.test.mjs`. This document records only irreducible visual and interaction judgment calls.

## 1. Visual Thesis — Quiet Blue Collaborative Workbench

1. **Task > Chrome**: Navigation, toolbars, and chrome stay quiet neutral grays so conversation prose, artifacts, and forms own visual attention.
2. **One Accent Color (Brand Blue)**: Brand blue (`--primary` / `--accent`) is reserved strictly for primary actions (send, save, create, connect), active execution, explicit selected modes, and awaiting-reply emphasis. Never paint navigation active rows, card borders, or decorative surfaces blue. Red/green/yellow signal danger, success, and warning only.
3. **One Primary Focus per Viewport**: Every surface has at most one primary action button and one clear focal task plane.

## 2. Spatial Hierarchy & Page Roles

- **Depth ladder**: `canvas (#f9f9f7 light) → rail / directory → work plane → focused surface (composer / permission card) → popover / dialog`.
- **Splits**: Use adjacent neutral tones and single opaque 1px hairline dividers—never stack parallel vertical borders or permanent panel drop shadows.
- **Collapsed rail**: When the main sidebar collapses, both the sidebar and its divider exit the canvas completely; the restore trigger sits in the native window safe area and surface headers yield only the actual offset.
- **Desktop window plane**: Native titlebar controls and `--desktop-window-trailing-control-inset` stay symmetric; drag regions use `data-desktop-window-drag-region`.
- **Page roles**:
  - **Conversation / Room / Home**: Prose-first workbench; Composer is the primary task surface; timeline, feed, and thread stay visually distinct.
  - **Capability / Contacts / Memory / Workspace**: Flat, scannable list/catalog tool surfaces—no marketing hero cards or decorative elevation.
  - **Settings**: Single-column neutral form workbench using shared `UiInput`/`UiTextarea`/`UiCheckboxRow`/`UiSegmentedControl` primitives.

## 3. Color & Typography Judgment

- **Three themes** (`light`, `dark`, `rain`): Never use color as the sole status signal; maintain ≥4.5:1 WCAG text/placeholder contrast and pair `--success`/`--destructive` backgrounds with their matching `-foreground` tokens.
- **Active navigation rows**: Use warm/neutral surface fill, not brand blue.
- **Icons**: Monochrome 1.5px Lucide icons in chrome; no multi-color icon sprawl.
- **Typography discipline**: Use the shared 5-step scale (`12/13/14/16/20px`) and two weights (`400`/`600`) via `typography-styles.ts`. Avoid uppercase wide-tracking overlines, redundant subtitles, and `font-bold` in chrome.
- **Avatars**: Square rounded avatars (not `rounded-full`).

## 4. Surfaces, Actions & Overlays

- **Surface selection**: `desktop-rail` (navigation), `surface-panel` (flat workbench panes), `surface-popover` (elevated transient layers), `input-shell` / `composer-shell` (quiet inputs; cursor = focus, zero focus paint).
- **Shadows & gradients**: Shadows communicate elevation (popovers/dialogs), never importance. Avoid gratuitous decorative gradients.
- **Action states**:
  - ≤1 primary action per context; primary blue appears only when actionable (disabled primary degrades to neutral, while danger/success keep their tone at reduced contrast).
  - Pass explicit `aria-busy` for in-flight actions; never infer busy state from `disabled` or label text.
- **Tooltips & native surfaces**: Use `UiTooltip` only when label text isn't visible (avoid raw browser `title` tooltips on icon buttons); set `data-ui-native-surface` when overlaying native surfaces.
- **Keyboard & escape stacking**: `Escape` closes only the topmost popover/dialog and restores focus to its trigger.

## 5. Content Rendering & Non-Obvious Layout Pitfalls

- **Prose-first hierarchy**: Assistant answers render as bubbleless editable prose (never chat cards); user messages render in compact subtle bubbles with hover-revealed turn actions; tool execution rows stay quiet; AskUserQuestion and Permission prompts elevate into a single focused task surface.
- **Room differentiation**: Distinguish Room participants by name/avatar headers without assigning per-agent brand colors.
- **Code, tables, media, artifacts**: Light neutral code blocks, flat borderless tables, natural-aspect media, compact artifact rows (not giant bubbles).
- **Non-obvious layout & interaction pitfalls (do not regress)**:
  - **Flex-child 85% bubble trap**: User bubbles capped at `max-w-[85%]` inside flex containers need explicit shrink/min-width handling so long tokens wrap instead of overflowing the container.
  - **Grid `align-content: start`**: Multi-column catalog/workspace grids must align rows to `start` so sparse results don't stretch vertically across the viewport.
  - **Feed disclosure motion**: Use instant (non-animated) disclosure transitions inside scrolling feeds to avoid `ResizeObserver` / scroll-anchoring feedback loops.
  - **PDF iframe `load` event**: A PDF `<iframe>` firing `load` does not prove the document rendered successfully—never treat it as verified render completion.
  - **Anti-flicker & reduced motion**: Avoid pulsing container layouts during streaming; respect `prefers-reduced-motion` and `:focus-visible`.

## 6. Six-Point Visual Review Checklist

Before finishing any UI change, verify across narrow + desktop widths and all three themes (`light`, `dark`, `rain`):
1. Does the first viewport answer what this surface is and what single action matters most?
2. Is brand blue used only for primary actions, active runs, or explicit selected modes?
3. Are adjacent panes separated by neutral tone shifts and single hairlines without double borders or stray shadows?
4. Do text fields remain completely unpainted on focus while buttons/controls retain clear `:focus-visible` rings?
5. Do popovers, dialogs, and Escape stacking restore focus cleanly without clipping at narrow viewports?
6. Did you remove any redundant wrappers, subtitles, or decorative chrome that doesn't earn its pixels?
