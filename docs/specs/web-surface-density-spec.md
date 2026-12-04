# Web Surface Information Density Contract

## 1. Default Information Budget

The first viewport of any surface must answer five questions without hunting: (1) what this surface is, (2) current status, (3) key differences between choices, (4) what action happens next, and (5) what went wrong + how to recover.

| Default Layer (Always Visible) | On-Demand Layer (Detail / Drawer / Diagnostics) |
| --- | --- |
| Purpose, 1–2 line summary, choice differences, trigger/schedule summary, actionable error, human identity | Protocol names, binding keys, session keys, request IDs, raw filesystem paths, stack traces |

Never shrink font size or hit targets just to cram more metadata onto the default layer.

## 2. Page Copy & Surface Rules

- Use stable noun page titles—no marketing slogans or decorative taglines.
- Avoid duplicating page identity on mobile (do not repeat the mobile app bar title as an identical H1 immediately below).
- Show real 1–2 line summaries: leave blank when missing on capability/admin cards, and use `"暂无描述"` in the contacts sidebar.
- Surface choice differences inline so users don't have to open every item to compare options.
- Keep `AGENTS.md` / instruction context visible where relevant rather than hiding it behind opaque toggles.
- Empty states and errors must state impact + next step with at most one primary action; never leak raw stack traces, internal request IDs, or generic `"服务内部错误"` / `"Internal Server Error"` copy.
- Keep action hierarchy clear; ellipsis menus contain only real, currently applicable actions (never disabled placeholders).
- Narrow viewports must preserve decision-critical information rather than silently truncating it away.
