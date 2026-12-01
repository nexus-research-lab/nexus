// INPUT: 已列出的文件快照、文件名与当前行选择/展开值。
// OUTPUT: 层级节点、Material 图标与有限文件行投影。
// POS: 文件树纯模型；不请求文件、持有展开状态或执行目录动作。

import archiveIconSrc from "material-icon-theme/icons/zip.svg";
import audioIconSrc from "material-icon-theme/icons/audio.svg";
import cIconSrc from "material-icon-theme/icons/c.svg";
import configIconSrc from "material-icon-theme/icons/settings.svg";
import cppIconSrc from "material-icon-theme/icons/cpp.svg";
import cssIconSrc from "material-icon-theme/icons/css.svg";
import csharpIconSrc from "material-icon-theme/icons/csharp.svg";
import dartIconSrc from "material-icon-theme/icons/dart.svg";
import databaseIconSrc from "material-icon-theme/icons/database.svg";
import dockerIconSrc from "material-icon-theme/icons/docker.svg";
import fileIconSrc from "material-icon-theme/icons/file.svg";
import folderIconSrc from "material-icon-theme/icons/folder.svg";
import folderOpenIconSrc from "material-icon-theme/icons/folder-open.svg";
import fontIconSrc from "material-icon-theme/icons/font.svg";
import goIconSrc from "material-icon-theme/icons/go.svg";
import goModuleIconSrc from "material-icon-theme/icons/go-mod.svg";
import graphqlIconSrc from "material-icon-theme/icons/graphql.svg";
import htmlIconSrc from "material-icon-theme/icons/html.svg";
import imageIconSrc from "material-icon-theme/icons/image.svg";
import javaIconSrc from "material-icon-theme/icons/java.svg";
import javascriptIconSrc from "material-icon-theme/icons/javascript.svg";
import jsonIconSrc from "material-icon-theme/icons/json.svg";
import kotlinIconSrc from "material-icon-theme/icons/kotlin.svg";
import lessIconSrc from "material-icon-theme/icons/less.svg";
import lockIconSrc from "material-icon-theme/icons/lock.svg";
import logIconSrc from "material-icon-theme/icons/log.svg";
import luaIconSrc from "material-icon-theme/icons/lua.svg";
import makefileIconSrc from "material-icon-theme/icons/makefile.svg";
import markdownIconSrc from "material-icon-theme/icons/markdown.svg";
import npmIconSrc from "material-icon-theme/icons/npm.svg";
import pdfIconSrc from "material-icon-theme/icons/pdf.svg";
import perlIconSrc from "material-icon-theme/icons/perl.svg";
import phpIconSrc from "material-icon-theme/icons/php.svg";
import pnpmIconSrc from "material-icon-theme/icons/pnpm.svg";
import powerpointIconSrc from "material-icon-theme/icons/powerpoint.svg";
import protoIconSrc from "material-icon-theme/icons/proto.svg";
import pythonIconSrc from "material-icon-theme/icons/python.svg";
import rIconSrc from "material-icon-theme/icons/r.svg";
import reactIconSrc from "material-icon-theme/icons/react.svg";
import reactTypescriptIconSrc from "material-icon-theme/icons/react_ts.svg";
import rubyIconSrc from "material-icon-theme/icons/ruby.svg";
import rustIconSrc from "material-icon-theme/icons/rust.svg";
import sassIconSrc from "material-icon-theme/icons/sass.svg";
import scalaIconSrc from "material-icon-theme/icons/scala.svg";
import shellIconSrc from "material-icon-theme/icons/console.svg";
import swiftIconSrc from "material-icon-theme/icons/swift.svg";
import tableIconSrc from "material-icon-theme/icons/table.svg";
import textIconSrc from "material-icon-theme/icons/document.svg";
import tomlIconSrc from "material-icon-theme/icons/toml.svg";
import tsconfigIconSrc from "material-icon-theme/icons/tsconfig.svg";
import typescriptIconSrc from "material-icon-theme/icons/typescript.svg";
import videoIconSrc from "material-icon-theme/icons/video.svg";
import viteIconSrc from "material-icon-theme/icons/vite.svg";
import wordIconSrc from "material-icon-theme/icons/word.svg";
import xmlIconSrc from "material-icon-theme/icons/xml.svg";
import yamlIconSrc from "material-icon-theme/icons/yaml.svg";

import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

/**
 * 文件树消费的目录条目形状；与 Agent workspace 协议条目结构一致，由调用方直接传入协议对象。
 * 共享 UI 在此声明自身所需契约，不反向依赖领域协议类型。
 */
export interface WorkspaceTreeEntry {
  path: string;
  name: string;
  is_dir: boolean;
  has_children?: boolean;
  size?: number | null;
  modified_at: string;
  depth: number;
}

export interface WorkspaceFileTreeNode {
  children: WorkspaceFileTreeNode[];
  entry: WorkspaceTreeEntry;
}

interface WorkspaceFileVisual {
  iconSrc: string;
}

interface WorkspaceFileVisualNameRule extends WorkspaceFileVisual {
  pattern: RegExp;
}

interface WorkspaceFileTreeRowPresentation {
  actionsVisible: boolean;
  chevronClassName: string;
  isDirectoryTarget: boolean;
  isSelected: boolean;
  nameClassName: string;
  paddingLeft: number;
  rowClassName: string;
  showChildren: boolean;
}

const DEFAULT_FILE_VISUAL: WorkspaceFileVisual = {
  iconSrc: fileIconSrc,
};

const NO_EXTENSION_VISUAL: WorkspaceFileVisual = {
  iconSrc: textIconSrc,
};

function buildExtensionVisual(
  iconSrc: string,
  extensions: readonly string[],
): Array<readonly [string, WorkspaceFileVisual]> {
  const visual = { iconSrc };
  return extensions.map((extension) => [extension, visual] as const);
}

const FILE_VISUAL_NAME_RULES: WorkspaceFileVisualNameRule[] = [
  { iconSrc: npmIconSrc, pattern: /^package(?:-lock)?\.json$/ },
  { iconSrc: pnpmIconSrc, pattern: /^pnpm-(?:lock|workspace)\.ya?ml$/ },
  { iconSrc: tsconfigIconSrc, pattern: /^(?:js|ts)config(?:\..+)?\.json$/ },
  { iconSrc: viteIconSrc, pattern: /^vite\.config\./ },
  { iconSrc: dockerIconSrc, pattern: /^dockerfile(?:\..+)?$/ },
  { iconSrc: makefileIconSrc, pattern: /^makefile(?:\..+)?$/ },
  { iconSrc: goModuleIconSrc, pattern: /^go\.(?:mod|sum)$/ },
  { iconSrc: markdownIconSrc, pattern: /^readme(?:\..+)?$/ },
  { iconSrc: configIconSrc, pattern: /^\.env(?:\..+)?$/ },
];

const FILE_VISUAL_BY_EXTENSION = new Map<string, WorkspaceFileVisual>([
  ...buildExtensionVisual(imageIconSrc, [
    "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif",
  ]),
  ...buildExtensionVisual(archiveIconSrc, [
    "zip", "tar", "gz", "rar", "7z", "bz2", "xz",
  ]),
  ...buildExtensionVisual(tableIconSrc, ["xlsx", "xls", "csv", "ods"]),
  ...buildExtensionVisual(jsonIconSrc, ["json", "jsonl"]),
  ...buildExtensionVisual(htmlIconSrc, ["html", "htm"]),
  ...buildExtensionVisual(javascriptIconSrc, ["js", "mjs", "cjs"]),
  ...buildExtensionVisual(typescriptIconSrc, ["ts", "mts", "cts"]),
  ...buildExtensionVisual(reactIconSrc, ["jsx"]),
  ...buildExtensionVisual(reactTypescriptIconSrc, ["tsx"]),
  ...buildExtensionVisual(pythonIconSrc, ["py", "pyw"]),
  ...buildExtensionVisual(goIconSrc, ["go"]),
  ...buildExtensionVisual(rustIconSrc, ["rs"]),
  ...buildExtensionVisual(javaIconSrc, ["java", "class", "jar"]),
  ...buildExtensionVisual(cIconSrc, ["c", "h"]),
  ...buildExtensionVisual(cppIconSrc, ["cc", "cpp", "cxx", "hpp"]),
  ...buildExtensionVisual(csharpIconSrc, ["cs"]),
  ...buildExtensionVisual(swiftIconSrc, ["swift"]),
  ...buildExtensionVisual(kotlinIconSrc, ["kt", "kts"]),
  ...buildExtensionVisual(dartIconSrc, ["dart"]),
  ...buildExtensionVisual(phpIconSrc, ["php"]),
  ...buildExtensionVisual(rubyIconSrc, ["rb"]),
  ...buildExtensionVisual(luaIconSrc, ["lua"]),
  ...buildExtensionVisual(perlIconSrc, ["pl", "pm"]),
  ...buildExtensionVisual(rIconSrc, ["r"]),
  ...buildExtensionVisual(scalaIconSrc, ["scala", "sc"]),
  ...buildExtensionVisual(shellIconSrc, ["sh", "bash", "zsh", "fish"]),
  ...buildExtensionVisual(databaseIconSrc, ["sql", "db", "sqlite", "sqlite3"]),
  ...buildExtensionVisual(graphqlIconSrc, ["graphql", "gql"]),
  ...buildExtensionVisual(protoIconSrc, ["proto"]),
  ...buildExtensionVisual(cssIconSrc, ["css"]),
  ...buildExtensionVisual(sassIconSrc, ["sass", "scss"]),
  ...buildExtensionVisual(lessIconSrc, ["less"]),
  ...buildExtensionVisual(yamlIconSrc, ["yaml", "yml"]),
  ...buildExtensionVisual(tomlIconSrc, ["toml"]),
  ...buildExtensionVisual(xmlIconSrc, ["xml"]),
  ...buildExtensionVisual(configIconSrc, ["ini", "conf", "cfg", "env"]),
  ...buildExtensionVisual(markdownIconSrc, ["md", "markdown", "mdx"]),
  ...buildExtensionVisual(textIconSrc, ["txt", "rst", "adoc"]),
  ...buildExtensionVisual(logIconSrc, ["log"]),
  ...buildExtensionVisual(lockIconSrc, ["lock"]),
  ...buildExtensionVisual(pdfIconSrc, ["pdf"]),
  ...buildExtensionVisual(wordIconSrc, ["doc", "docx", "odt", "rtf"]),
  ...buildExtensionVisual(powerpointIconSrc, ["ppt", "pptx", "odp"]),
  ...buildExtensionVisual(audioIconSrc, ["mp3", "wav", "ogg", "flac", "aac", "m4a"]),
  ...buildExtensionVisual(videoIconSrc, ["mp4", "mov", "webm", "mkv", "avi"]),
  ...buildExtensionVisual(fontIconSrc, ["ttf", "otf", "woff", "woff2"]),
]);

export interface FlattenedWorkspaceFileTreeRow {
  depth: number;
  entry: WorkspaceTreeEntry;
  hasChildren: boolean;
  isOpen: boolean;
}

const FAST_NAME_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function buildWorkspaceFileTree(
  entries: WorkspaceTreeEntry[],
): WorkspaceFileTreeNode[] {
  const roots: WorkspaceFileTreeNode[] = [];
  const nodeByPath = new Map<string, WorkspaceFileTreeNode>();
  const sortedEntries = [...entries].sort(compareWorkspaceEntries);

  for (const entry of sortedEntries) {
    const node = { children: [], entry };
    nodeByPath.set(entry.path, node);
    const parent = nodeByPath.get(getParentPath(entry.path));
    (parent?.children ?? roots).push(node);
  }

  return roots;
}

/** 将层级树按当前展开状态扁平化为可见行数组，供虚拟滚动与 O(1) 行级 memo 使用。 */
export function flattenVisibleWorkspaceTree(
  roots: readonly WorkspaceFileTreeNode[],
  expandedDirectories: ReadonlyMap<string, boolean>,
): FlattenedWorkspaceFileTreeRow[] {
  const rows: FlattenedWorkspaceFileTreeRow[] = [];

  const visit = (nodes: readonly WorkspaceFileTreeNode[], depth: number) => {
    for (const node of nodes) {
      const { entry, children } = node;
      // 仅对已有子节点数据的顶层目录默认展开；懒加载未取子项的目录默认折叠，避免首次打开即爆发 N 次请求。
      const defaultOpen = depth === 0 && children.length > 0;
      const isOpen = entry.is_dir
        ? (expandedDirectories.get(entry.path) ?? defaultOpen)
        : false;
      const hasChildren = entry.is_dir && (
        children.length > 0 || entry.has_children === true
      );
      rows.push({
        depth,
        entry,
        hasChildren,
        isOpen,
      });
      if (entry.is_dir && isOpen && children.length > 0) {
        visit(children, depth + 1);
      }
    }
  };

  visit(roots, 0);
  return rows;
}

export function getWorkspaceFileVisual(name: string): WorkspaceFileVisual {
  const normalizedName = name.toLowerCase();
  const nameRule = FILE_VISUAL_NAME_RULES.find(({ pattern }) => (
    pattern.test(normalizedName)
  ));
  if (nameRule) {
    return { iconSrc: nameRule.iconSrc };
  }
  const extension = getFileExtension(normalizedName);
  if (!extension) {
    return NO_EXTENSION_VISUAL;
  }
  return FILE_VISUAL_BY_EXTENSION.get(extension) ?? DEFAULT_FILE_VISUAL;
}

export function getWorkspaceDirectoryIcon(isOpen: boolean): string {
  return isOpen ? folderOpenIconSrc : folderIconSrc;
}

export function getWorkspaceFileTreeRowPresentation({
  depth,
  isDir,
  isDirectoryTarget,
  isOpen,
  isSelected,
}: {
  depth: number;
  isDir: boolean;
  isDirectoryTarget: boolean;
  isOpen: boolean;
  isSelected: boolean;
}): WorkspaceFileTreeRowPresentation {
  return {
    actionsVisible: isSelected,
    chevronClassName: cn(
      "h-3 w-3 shrink-0 transition-transform",
      isSelected ? "text-(--icon-default)" : "text-(--icon-muted)",
      isOpen && "rotate-90",
    ),
    isDirectoryTarget,
    isSelected,
    nameClassName: cn(
      "min-w-0 truncate",
      getUiTypographyClassName({
        role: "supporting",
        tone: isSelected ? "strong" : "default",
        weight: "regular",
      }),
    ),
    paddingLeft: 8 + depth * 12,
    rowClassName: cn(
      "group/item relative flex h-7 min-w-0 w-full items-center radius-control-md pr-1 text-left transition-colors",
      isSelected
        ? "bg-(--surface-sidebar-active-background) text-(--text-strong)"
        : "text-(--text-default) hover:bg-(--surface-interactive-hover-background) hover:text-(--text-strong)",
    ),
    showChildren: isDir && isOpen,
  };
}

function compareWorkspaceEntries(
  left: WorkspaceTreeEntry,
  right: WorkspaceTreeEntry,
): number {
  const leftDepth = countPathSeparators(left.path);
  const rightDepth = countPathSeparators(right.path);
  if (leftDepth !== rightDepth) {
    return leftDepth - rightDepth;
  }
  if (left.is_dir !== right.is_dir) {
    return left.is_dir ? -1 : 1;
  }
  return FAST_NAME_COLLATOR.compare(left.name, right.name)
    || (left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
}

function countPathSeparators(path: string): number {
  let count = 0;
  for (let i = 0; i < path.length; i += 1) {
    if (path.charCodeAt(i) === 47) {
      count += 1;
    }
  }
  return count;
}

function getParentPath(path: string): string {
  const separatorIndex = path.lastIndexOf("/");
  return separatorIndex < 0 ? "" : path.slice(0, separatorIndex);
}

function getFileExtension(name: string): string | null {
  const lastDotIndex = name.lastIndexOf(".");
  if (lastDotIndex <= 0 || lastDotIndex === name.length - 1) {
    return null;
  }
  return name.slice(lastDotIndex + 1);
}
