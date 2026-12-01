import ts from "typescript";

export const GOVERNED_ROOTS = [
  ...["button", "dialog", "form", "list", "menu", "navigation", "overlay", "typography", "workspace/catalog"]
    .map((owner) => `src/shared/ui/${owner}`),
  "src/shared/lib",
  "src/shared/navigation",
];
const CONTRACT_FIELDS = ["INPUT", "OUTPUT", "POS"];
const DIRECTORY_DOC_FIELDS = [/^\s*L2 \| 父级[:：]\s*\S/m, /^\s*\[PROTOCOL\][:：]\s*\S/m];

export function isProductionTypeScriptFile(fileName) {
  return /\.tsx?$/.test(fileName) && !/(?:\.(?:test|spec)\.tsx?|\.d\.ts)$/.test(fileName);
}

/** A directory doc module is an `index.ts` whose only code is `export {};`. */
export function isDirectoryDocModule(fileName, source) {
  return /(?:^|\/)index\.ts$/.test(fileName) && stripComments(source).trim() === "export {};";
}

export function getDirectoryDocErrors(source) {
  const header = leadingComments(source).join("\n");
  return DIRECTORY_DOC_FIELDS.every((pattern) => pattern.test(header.replace(/^\s*\*\s?/gm, "")))
    ? []
    : ["Directory doc index.ts must open with an L2 header: responsibilities, `L2 | 父级: ...` and `[PROTOCOL]: ...`"];
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function leadingComments(source) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, source);
  const comments = [];
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) {
      comments.push(scanner.getTokenText());
    } else if (token !== ts.SyntaxKind.WhitespaceTrivia && token !== ts.SyntaxKind.NewLineTrivia && token !== ts.SyntaxKind.ShebangTrivia) {
      break;
    }
  }
  return comments;
}

export function getFileContractErrors(source) {
  const comments = leadingComments(source);
  const fields = comments.flatMap((comment) => comment
    .replace(/^\/\*+|\*\/$/g, "")
    .split(/\r?\n/)
    .flatMap((line) => {
      const match = line.replace(/^\s*(?:\/\/|\*)\s?/, "").match(/^\s*(INPUT|OUTPUT|POS)\s*[:：]\s*(.*?)\s*$/);
      return match ? [{ name: match[1], description: match[2] }] : [];
    }));
  const errors = [];
  if (fields.map(({ name }) => name).join("/") !== CONTRACT_FIELDS.join("/")) {
    errors.push("Declare INPUT / OUTPUT / POS exactly once, in order, in comments before the first code token");
  }
  for (const { name, description } of fields) {
    if (!description || /^(?:TODO\b|TBD\b|FIXME\b|待补充|待填写|占位|\.{3}|…)/i.test(description)) {
      errors.push(`${name} requires a non-empty description of this file's actual responsibility`);
    }
  }
  return errors;
}
