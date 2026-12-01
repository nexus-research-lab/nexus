// INPUT: web/src 下全部生产 TypeScript 模块及其静态 import/re-export/type import 边。
// OUTPUT: 生产模块级循环依赖为零的仓库门禁；失败时列出每个环的全部模块。
// POS: 依赖方向 ESLint 规则之外的全图检查；动态 import 是懒加载边界，不计入环。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { isProductionTypeScriptFile } from "./frontend-file-contract.mjs";
import {
  collectFrontendStaticModuleEdges,
  findFrontendModuleCycles,
} from "./frontend-dependency-model.mjs";

const webRoot = fileURLToPath(new URL("..", import.meta.url));

function listProductionModules(directory) {
  return fs.readdirSync(path.join(webRoot, directory), { withFileTypes: true }).flatMap((entry) => {
    const relative = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return listProductionModules(relative);
    return isProductionTypeScriptFile(relative) ? [relative] : [];
  });
}

function toModule(filePath) {
  return filePath.replace(/\.[cm]?[jt]sx?$/, "").replace(/\/index$/, "");
}

test("production frontend modules have no import cycles", () => {
  const files = listProductionModules("src");
  const graph = new Map(files.map((file) => [
    toModule(file),
    collectFrontendStaticModuleEdges(file, fs.readFileSync(path.join(webRoot, file), "utf8")),
  ]));
  const cycles = findFrontendModuleCycles(graph);
  assert.deepEqual(cycles, [], `Break each cycle by moving the shared contract to its owner:\n${
    cycles.map((cycle) => `  ${cycle.join(" <-> ")}`).join("\n")
  }`);
});
