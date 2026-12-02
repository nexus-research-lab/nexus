// INPUT: xterm.js 活动屏幕缓冲区（buffer.active）、最大逻辑行数与字符预算上限。
// OUTPUT: 合并软换行、去除尾部空行并按预算截断后的最近终端纯文本输出。
// POS: 工作台终端「发送最近输出」纯函数提取器，隔离 DOM/xterm 渲染细节便于单测。

export interface TerminalBufferLineLike {
  isWrapped: boolean;
  translateToString: (trimRight?: boolean) => string;
}

export interface TerminalBufferLike {
  getLine: (index: number) => TerminalBufferLineLike | undefined;
  length: number;
}

const DEFAULT_RECENT_TERMINAL_LINES = 80;
const DEFAULT_RECENT_TERMINAL_MAX_CHARS = 12_000;
// 聊天输入框使用正文字体而非 Nerd Font；剥离私用区（PUA）提示符图标避免粘贴后显示为乱码方块。
const PRIVATE_USE_ICON_PATTERN = /[\uE000-\uF8FF]|[\u{F0000}-\u{FFFFD}]|[\u{100000}-\u{10FFFD}]/gu;

function sanitizeLineForChat(line: string): string {
  if (!PRIVATE_USE_ICON_PATTERN.test(line)) {
    return line;
  }
  PRIVATE_USE_ICON_PATTERN.lastIndex = 0;
  const startedWithPua = /^[\s]*(?:[\uE000-\uF8FF]|[\u{F0000}-\u{FFFFD}]|[\u{100000}-\u{10FFFD}])/u.test(line);
  const cleaned = line
    .replace(PRIVATE_USE_ICON_PATTERN, "")
    .replace(/ {2,}/g, (spaces, offset: number) => (offset === 0 && !startedWithPua ? spaces : " "));
  return startedWithPua ? cleaned.trimStart() : cleaned;
}

/** 从 xterm.js 活动缓冲区尾部提取最近的可读输出（自动拼接软换行，去除末尾空白行与私用区图标）。 */
export function extractRecentTerminalOutput(
  buffer: TerminalBufferLike | null | undefined,
  maxLines = DEFAULT_RECENT_TERMINAL_LINES,
  maxChars = DEFAULT_RECENT_TERMINAL_MAX_CHARS,
): string {
  if (!buffer || buffer.length <= 0 || maxLines <= 0 || maxChars <= 0) {
    return "";
  }

  // 合并软换行得到逻辑行；只需扫描足以凑齐末尾逻辑行的缓冲区片段，避免超长 scrollback 遍历开销。
  const logicalLines: string[] = [];
  let currentParts: string[] = [];
  let startedNonEmpty = false;

  for (let index = buffer.length - 1; index >= 0; index -= 1) {
    const line = buffer.getLine(index);
    if (!line) continue;
    const text = line.translateToString(currentParts.length === 0);
    if (!startedNonEmpty && text.trim() === "" && !line.isWrapped) {
      continue;
    }
    startedNonEmpty = true;
    currentParts.push(text);
    if (!line.isWrapped) {
      currentParts.reverse();
      logicalLines.push(sanitizeLineForChat(currentParts.join("").trimEnd()).trimEnd());
      currentParts = [];
      if (logicalLines.length >= maxLines) {
        break;
      }
    }
  }

  if (currentParts.length > 0 && logicalLines.length < maxLines) {
    currentParts.reverse();
    logicalLines.push(sanitizeLineForChat(currentParts.join("").trimEnd()).trimEnd());
  }

  logicalLines.reverse();
  const joined = logicalLines.join("\n").trim();
  if (!joined) {
    return "";
  }
  if (joined.length <= maxChars) {
    return joined;
  }

  // 超出字符上限时保留尾部（最新报错），尽量对齐到换行符边界。
  let start = joined.length - maxChars;
  const nextNewline = joined.indexOf("\n", start);
  if (nextNewline >= 0 && nextNewline + 1 < joined.length) {
    start = nextNewline + 1;
  }
  return joined.slice(start);
}
