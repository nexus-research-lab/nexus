# Web Dialog Design Contract

Browser native `alert`/`confirm`/`prompt` are banned by ESLint (`no-alert`), and numeric `z-index` utilities are banned by `nexus/semantic-style-owners`. `UiDialogBackdrop` owns modality, auto-title, and unique IDs; use the shared IME helper in `src/shared/lib/` rather than ad-hoc `isComposing`/`keyCode === 229` checks.

## Dialog Archetypes & UX Rules

- **Decision / confirmation (`ConfirmDialog`)**: Short concrete title + exact consequence + clear action verbs. Avoid boilerplate ("请确认" / "不可恢复"); communicate danger through copy and button tone, not decorative warning cards or giant icons.
- **Connection, auth & compact forms**: Plain header/footer, show only fields needed for the current step, collapse setup tutorials, use a single functional container for QR/pairing codes, and never surface generic `"服务内部错误"`.
- **Pickers & workbenches**: Use compact lists or segmented controls for few options, flat rows (never card-wrapped options) for catalogs, a workbench layout for sustained browsing, and single-column collapse on narrow screens.
- **Media / file previewers**: Filename-only header (no `"图片预览"` chrome); chromeless canvas previews must retain a visually hidden accessible name and an explicit close action.
- **Management catalogs & history**: Lead with identity, status, and actions; push diagnostics on demand and drop redundant labels.
- **Close vs. Cancel vs. Submit**: Keep close (dismiss), cancel (abort pending intent), and submit semantics distinct; display async in-flight/failure states in place without silently dismissing or losing user input.
