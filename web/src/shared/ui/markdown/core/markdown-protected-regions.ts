// INPUT: 一份完整 Markdown 源文。
// OUTPUT: 判断偏移是否位于行内代码或未闭合围栏代码内的查询函数。
// POS: 预处理保护边界的单次 O(N) 索引；流式正文每帧重算时避免逐匹配点全文重扫。

import { readMarkdownFenceMarker, type MarkdownFenceMarker } from "./markdown-code-model";

interface MarkdownRange { start: number; end: number }

interface MarkdownLineState {
  start: number;
  /** 本行之前仍未闭合的围栏；null 表示本行开始时位于普通正文。 */
  openFence: MarkdownFenceMarker | null;
  line: string;
}

const FENCE_CANDIDATE_PATTERN = /^ {0,3}[`~]/;

export function createMarkdownProtectedRegionMatcher(content: string): (offset: number) => boolean {
  const inlineCodeRanges = readInlineCodeRanges(content);
  const lines = readFenceLineStates(content);
  return (offset) => (
    isInRanges(inlineCodeRanges, offset) || isInsideOpenFence(lines, offset)
  );
}

/** 有序、互不重叠区间上的二分查找。 */
export function isInRanges(ranges: readonly MarkdownRange[], offset: number): boolean {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const range = ranges[middle];
    if (offset < range.start) {
      high = middle - 1;
    } else if (offset >= range.end) {
      low = middle + 1;
    } else {
      return true;
    }
  }
  return false;
}

// 与逐点扫描语义一致：反引号串按出现顺序配对同长度的下一串，奇数个反斜杠转义的开串跳过；
// 不考虑围栏，围栏内部由围栏判定独立保护。
function readInlineCodeRanges(content: string): MarkdownRange[] {
  const runs = Array.from(content.matchAll(/`+/g), (match) => ({
    length: match[0].length,
    start: match.index,
  }));
  const indexesByLength = new Map<number, number[]>();
  runs.forEach((run, index) => {
    const indexes = indexesByLength.get(run.length);
    if (indexes) {
      indexes.push(index);
    } else {
      indexesByLength.set(run.length, [index]);
    }
  });

  const ranges: MarkdownRange[] = [];
  for (let index = 0; index < runs.length; index++) {
    const opening = runs[index];
    if (countPrecedingBackslashes(content, opening.start) % 2 === 1) continue;
    const closingIndex = findNextIndex(indexesByLength.get(opening.length) ?? [], index);
    if (closingIndex < 0) continue;
    const closing = runs[closingIndex];
    ranges.push({ start: opening.start, end: closing.start + closing.length });
    index = closingIndex;
  }
  return ranges;
}

function countPrecedingBackslashes(content: string, offset: number): number {
  let count = 0;
  for (let cursor = offset - 1; cursor >= 0 && content[cursor] === "\\"; cursor--) {
    count += 1;
  }
  return count;
}

function findNextIndex(sortedIndexes: readonly number[], after: number): number {
  let low = 0;
  let high = sortedIndexes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sortedIndexes[middle] <= after) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low < sortedIndexes.length ? sortedIndexes[low] : -1;
}

function readFenceLineStates(content: string): MarkdownLineState[] {
  const states: MarkdownLineState[] = [];
  let openFence: MarkdownFenceMarker | null = null;
  let cursor = 0;
  for (const line of content.match(/[^\n]*(?:\n|$)/g)?.filter((item) => item.length > 0) ?? []) {
    states.push({ line, openFence, start: cursor });
    openFence = applyFenceMarker(openFence, readMarkdownFenceMarker(line));
    cursor += line.length;
  }
  states.push({ line: "", openFence, start: cursor });
  return states;
}

function applyFenceMarker(
  openFence: MarkdownFenceMarker | null,
  marker: MarkdownFenceMarker | null,
): MarkdownFenceMarker | null {
  if (!marker) return openFence;
  if (!openFence) return marker;
  return marker.marker === openFence.marker && marker.length >= openFence.length
    ? null
    : openFence;
}

// 偏移所在行只看偏移之前的部分：行首的围栏标记在偏移之后仍可被判为已开启。
function isInsideOpenFence(lines: readonly MarkdownLineState[], offset: number): boolean {
  let low = 0;
  let high = lines.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (lines[middle].start <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  const state = lines[low];
  const prefixLength = offset - state.start;
  if (prefixLength <= 0 || !FENCE_CANDIDATE_PATTERN.test(state.line)) {
    return state.openFence !== null;
  }
  const marker = readMarkdownFenceMarker(state.line.slice(0, prefixLength));
  return applyFenceMarker(state.openFence, marker) !== null;
}
