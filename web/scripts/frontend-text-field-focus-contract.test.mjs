// INPUT: Every production CSS module and TS/TSX class string under src/.
// OUTPUT: Text fields (input shells, dialog inputs, textareas, contenteditable, plain text inputs) fail the gate
//         when focus paints a ring, glow, outline or coloured border.
// POS: Static guard for design.md "文本输入框聚焦不加激活态"; the caret is the focus.

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

const TEXT_FIELD = /\.input-shell\b|\.dialog-input\b|\btextarea\b|\[contenteditable\]|\binput\b(?!\s*:is\(\s*\[type|\s*\[type)/;
const FOCUS = /:focus(?:-within|-visible)?\b/;
const PAINT = /^\s*(box-shadow|border(?:-color)?|outline(?:-color)?|ring)\s*:\s*([\s\S]+?)\s*$/;
const NEUTRAL_VALUE = /^(none|0|transparent)\s*(!important)?$/;
// Tailwind: focus:/focus-within: may only reset (ring-0, border-0, outline-none, shadow-none).
const TAILWIND_FOCUS_PAINT = /(?:^|[\s"'`])(?:group-|peer-)?focus(?:-within)?:(?:border|ring|shadow|outline)(?:-(?!0\b|none\b|transparent\b)[\w[\]():%#.,/-]+)?(?=[\s"'`]|$)/g;

function splitSelectors(selector) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of selector) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

export function findTextFieldFocusPaint(path, source) {
  const issues = [];
  if (path.endsWith(".css")) {
    const css = source.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const offenders = splitSelectors(match[1]).filter((item) => FOCUS.test(item) && TEXT_FIELD.test(item));
      if (offenders.length === 0) continue;
      for (const declaration of match[2].split(";")) {
        const paint = PAINT.exec(declaration);
        if (paint && !NEUTRAL_VALUE.test(paint[2].trim())) {
          issues.push(`${path}: ${offenders.join(", ")} sets ${paint[1]} on focus`);
        }
      }
    }
    return issues;
  }
  for (const match of source.matchAll(TAILWIND_FOCUS_PAINT)) {
    issues.push(`${path}: ${match[0].trim()}`);
  }
  return issues;
}

async function productionSources(directory, prefix = "src") {
  const sources = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = `${prefix}/${entry.name}`;
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
    if (entry.isDirectory()) {
      sources.push(...await productionSources(url, path));
    } else if (/\.(css|tsx?)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      sources.push({ path, source: await readFile(url, "utf8") });
    }
  }
  return sources;
}

test("the detector flags focus paint on text fields and leaves toggles, buttons and resets alone", () => {
  assert.deepEqual(findTextFieldFocusPaint("a.css", ".input-shell:focus-within { border-color: blue; }").length, 1);
  assert.deepEqual(findTextFieldFocusPaint("a.css", ".dialog-input:focus { box-shadow: 0 0 0 2px blue; }").length, 1);
  assert.deepEqual(findTextFieldFocusPaint("a.css", ".row:has(textarea:focus-visible) { box-shadow: 0 0 0 2px red; }").length, 1);
  assert.deepEqual(findTextFieldFocusPaint("a.css", ":is(a, input, textarea):focus-visible {\n  box-shadow:\n    0 0 0 4px var(--ring);\n}").length, 1);
  assert.deepEqual(findTextFieldFocusPaint("a.css", ":is(input, textarea):focus { outline: none; }"), []);
  assert.deepEqual(findTextFieldFocusPaint("a.css", ':is(button, input:is([type="checkbox"])):focus-visible { box-shadow: 0 0 0 4px blue; }'), []);
  assert.deepEqual(findTextFieldFocusPaint("a.css", ".row:has(input:focus-visible) { background: grey; }"), []);
  assert.deepEqual(findTextFieldFocusPaint("v.tsx", '<div className="border focus-within:border-(--ring)" />').length, 1);
  assert.deepEqual(findTextFieldFocusPaint("v.tsx", '<input className="outline-none focus:ring-0 focus:border-0 focus:outline-none" />'), []);
  assert.deepEqual(findTextFieldFocusPaint("v.tsx", '<button className="focus-visible:ring-2 has-[input:focus]:ring-2" />'), []);
});

test("no production text field paints an active state on focus", async () => {
  const sources = await productionSources(new URL("../src/", import.meta.url));
  const issues = sources.flatMap(({ path, source }) => findTextFieldFocusPaint(path, source));
  assert.deepEqual(issues, [], "Text fields keep their resting look on focus; see design.md");
});
