import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Linter } from "eslint";
import parser from "typescript-eslint";
import { isDirectoryDocModule, isProductionTypeScriptFile } from "./frontend-file-contract.mjs";
import { frontendRules } from "./frontend-lint-rules.mjs";

const linter = new Linter();
function lint(source, filename, rule) {
  return linter.verify(
    source,
    [{ files: ["**/*.{ts,tsx}"], languageOptions: { parser: parser.parser }, plugins: { nexus: { rules: frontendRules } }, rules: { [`nexus/${rule}`]: "error" } }],
    { filename },
  );
}

test("production file selection includes nested modules and excludes tests and declarations", () => {
  for (const fileName of ["button.tsx", "form-control-styles.ts", "nested/control.tsx"]) {
    assert.equal(isProductionTypeScriptFile(fileName), true, fileName);
  }
  for (const fileName of ["button.test.tsx", "search-query.test.ts", "field.spec.tsx", "env.d.ts", "CLAUDE.md"]) {
    assert.equal(isProductionTypeScriptFile(fileName), false, fileName);
  }
});

test("ESLint diagnoses relative, alias, re-export and dynamic upward dependencies", () => {
  for (const source of ['import "@/features/example/public";', 'export { value } from "../features/example/public";', 'const load = () => import("@/features/example/public");']) {
    assert.equal(lint(source, "src/shared/example.ts", "dependency-direction").length, 1);
  }
  assert.equal(lint('import "@/shared/ui/button";', "src/features/example.ts", "dependency-direction").length, 0);
});

test("semantic style lint examines syntax values without interpreting comments as UI", () => {
  assert.equal(lint('const style = "z-[999]";', "src/features/example.ts", "semantic-style-owners").length, 1);
  assert.equal(lint('const style = "duration-200";', "src/features/example.ts", "semantic-style-owners").length, 1);
  assert.equal(lint('const style = "bg-[#ff00aa]";', "src/features/example.ts", "semantic-style-owners").length, 1);
  assert.equal(lint('// z-[999] duration-200 bg-[#ff00aa]\nconst style = "ui-layer-popover";', "src/features/example.ts", "semantic-style-owners").length, 0);
});

test("src contains no per-directory CLAUDE.md/AGENTS.md or doc-only export {} index.ts placeholders", () => {
  const webRoot = new URL("..", import.meta.url);
  const strayMd = execFileSync("git", ["ls-files", "src/**CLAUDE.md", "src/**AGENTS.md"], { cwd: webRoot, encoding: "utf8" }).trim();
  assert.equal(strayMd, "", `Remove per-directory Markdown under src:\n${strayMd}`);

  const indexFiles = execFileSync("git", ["ls-files", "src/**/index.ts", "src/index.ts"], { cwd: webRoot, encoding: "utf8" })
    .split(/\r?\n/)
    .filter(Boolean);
  const docOnly = indexFiles.filter((rel) => {
    try {
      return isDirectoryDocModule(rel, readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
    } catch {
      return false;
    }
  });
  assert.deepEqual(docOnly, [], `Delete doc-only export {} index.ts files instead of maintaining L2 prose:\n${docOnly.join("\n")}`);
});

test("src contains no generic catch-all utils/helpers/common filenames", () => {
  const webRoot = new URL("..", import.meta.url);
  const tracked = execFileSync("git", ["ls-files", "src"], { cwd: webRoot, encoding: "utf8" })
    .split(/\r?\n/)
    .filter(Boolean);
  const forbidden = new Set(["utils.ts", "utils.tsx", "helpers.ts", "helpers.tsx", "common.ts", "common.tsx"]);
  const hits = tracked.filter((file) => forbidden.has(file.split("/").pop() ?? ""));
  assert.deepEqual(hits, [], `Replace catch-all helper files with domain-named modules:\n${hits.join("\n")}`);
});

test("dev-only ui-gallery.html is never bundled as a Vite production entry", () => {
  const viteConfig = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
  assert.equal(/ui-gallery/i.test(viteConfig), false, "ui-gallery.html must remain dev-only and never appear in vite.config.ts");
});
