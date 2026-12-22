/**
 * INPUT: 已去重的历史/实时消息、窗口断点、阅读位置和优先让出预算的窗口端。
 * OUTPUT: 受 round/估算内存双预算约束、围绕阅读位置整轮保留的连续消息窗口及其断点。
 * POS: 浏览器消息内存边界；只淘汰完整根 round，canonical 历史与导航索引不受影响。
 */
import type { Message } from "@/types/conversation/message/entity";

export const MAX_LOADED_MESSAGE_ROUNDS = 320;
export const MAX_LOADED_MESSAGE_BYTES = 24 * 1024 * 1024;

interface MessageWindowGroup {
  bytes: number;
  key: string;
  messages: Message[];
  pinned: boolean;
}

/** 超出预算时优先被整轮丢弃的窗口端：head 为最旧一端，tail 为最新一端。 */
export type MessageWindowEdge = "head" | "tail";

/**
 * 浏览器驻留的消息窗口：一段连续历史，加上可选的一处断点。
 * gapAfterRoundId 指向断点前最后一个驻留 round；其后的 round（实时尾部）
 * 与它之间存在尚未加载的历史。null 表示窗口一直连到最新。
 */
export interface LoadedMessageWindow {
  gapAfterRoundId: string | null;
  messages: Message[];
}

export interface MessageWindowOptions {
  /** 读者正在看的 round；窗口从这里向外保留，不在窗口内的 id 被忽略。 */
  anchorRoundIds?: readonly string[];
  evict?: MessageWindowEdge;
  maxBytes?: number;
  maxRounds?: number;
}

/** 没有阅读位置的写入方（后台会话的消息缓存）使用的预算入口。 */
export function boundLoadedMessages(
  messages: Message[],
  options: MessageWindowOptions = {},
): Message[] {
  return boundMessageWindow(
    { gapAfterRoundId: null, messages },
    options,
  ).messages;
}

/** 闭区间 [start, end]：同一段连续 round 中被保留的部分。 */
interface RetainedRun {
  end: number;
  start: number;
}

/**
 * 超出 round/字节预算时整轮丢弃，未落库与流式中的 round 永不丢弃。
 * 保留范围从阅读位置向外生长：正在看的 round 与两侧紧邻的一轮无条件保留，
 * 剩余预算先给 evict 的对侧，再给 evict 一侧。紧邻一轮不受预算约束，因此单个
 * 超出预算的 round 也总能滚动到；没有阅读位置时从 evict 的对侧端点开始生长。
 *
 * 结果始终是「一段连续窗口 + 至多一处断点 + 连到最新的尾部」。
 */
export function boundMessageWindow(
  window: LoadedMessageWindow,
  options: MessageWindowOptions = {},
): LoadedMessageWindow {
  const maxBytes = Math.max(options.maxBytes ?? MAX_LOADED_MESSAGE_BYTES, 1);
  const maxRounds = Math.max(options.maxRounds ?? MAX_LOADED_MESSAGE_ROUNDS, 1);
  const evict = options.evict ?? "head";
  const groups = groupMessagesForWindow(window.messages);
  const gapIndex = window.gapAfterRoundId === null
    ? -1
    : groups.findIndex((group) => group.key === window.gapAfterRoundId);
  const gapAfterRoundId = gapIndex < 0 ? null : window.gapAfterRoundId;
  const totalBytes = groups.reduce((total, group) => total + group.bytes, 0);
  if (groups.length <= maxRounds && totalBytes <= maxBytes) {
    return gapAfterRoundId === window.gapAfterRoundId
      ? window
      : { gapAfterRoundId, messages: window.messages };
  }

  const selected = new Set<MessageWindowGroup>();
  let selectedBytes = 0;
  const select = (group: MessageWindowGroup): void => {
    if (!selected.has(group)) {
      selected.add(group);
      selectedBytes += group.bytes;
    }
  };
  const selectIfFits = (group: MessageWindowGroup | undefined): boolean => {
    if (!group) {
      return false;
    }
    const fits = selected.has(group) || (
      selected.size < maxRounds && selectedBytes + group.bytes <= maxBytes
    );
    if (fits) {
      select(group);
    }
    return fits;
  };
  const growRun = (segment: MessageWindowGroup[], seed: RetainedRun): RetainedRun => {
    let { end, start } = seed;
    segment.slice(start, end + 1).forEach(select);
    const growHead = (): void => {
      while (selectIfFits(segment[start - 1])) {
        start -= 1;
      }
    };
    const growTail = (): void => {
      while (selectIfFits(segment[end + 1])) {
        end += 1;
      }
    };
    (evict === "tail" ? [growHead, growTail] : [growTail, growHead])
      .forEach((grow) => grow());
    return { end, start };
  };
  /** 从最新一侧开始连续保留，遇到第一个放不下的 round 即停止；返回保留数量。 */
  const selectNewest = (segment: MessageWindowGroup[]): number => {
    let count = 0;
    while (selectIfFits(segment[segment.length - 1 - count])) {
      count += 1;
    }
    return count;
  };

  groups.filter((group) => group.pinned).forEach(select);
  const detached = gapIndex < 0 ? groups : groups.slice(0, gapIndex + 1);
  const latest = gapIndex < 0 ? [] : groups.slice(gapIndex + 1);
  const anchor = new Set(options.anchorRoundIds);
  const detachedAnchor = findAnchorRun(detached, anchor);
  const latestAnchor = findAnchorRun(latest, anchor);
  const readsLatest = latest.length > 0 && !detachedAnchor && (
    latestAnchor !== null || evict === "head"
  );

  let nextGapAfterRoundId: string | null;
  if (readsLatest) {
    const run = growRun(latest, latestAnchor ?? edgeRun(latest, evict));
    if (run.end < latest.length - 1) {
      // 尾部自身在阅读位置之后断开：断点只能有一处，旧窗口整段让出。
      nextGapAfterRoundId = latest[run.end].key;
    } else {
      const keptDetached = run.start === 0 ? selectNewest(detached) : 0;
      nextGapAfterRoundId = keptDetached > 0 ? gapAfterRoundId : null;
    }
  } else {
    const run = growRun(detached, detachedAnchor ?? edgeRun(detached, evict));
    selectNewest(latest);
    nextGapAfterRoundId = run.end < detached.length - 1
      ? detached[run.end].key
      : gapAfterRoundId;
  }

  return {
    gapAfterRoundId: nextGapAfterRoundId,
    messages: groups
      .filter((group) => selected.has(group))
      .flatMap((group) => group.messages),
  };
}

/** 阅读位置及其两侧紧邻的一轮；段内没有任何可见 round 时为 null。 */
function findAnchorRun(
  segment: MessageWindowGroup[],
  anchor: ReadonlySet<string>,
): RetainedRun | null {
  const first = segment.findIndex((group) => anchor.has(group.key));
  if (first < 0) {
    return null;
  }
  const last = segment.findLastIndex((group) => anchor.has(group.key));
  return {
    end: Math.min(segment.length - 1, last + 1),
    start: Math.max(0, first - 1),
  };
}

function edgeRun(
  segment: MessageWindowGroup[],
  evict: MessageWindowEdge,
): RetainedRun {
  const edge = evict === "tail" ? 0 : segment.length - 1;
  return { end: edge, start: edge };
}

/**
 * 与窗口相交的新页越过断点时断点随之后移：页内断点之后的 round 已经驻留，
 * 说明新页接上了断点后的尾部，窗口连到最新；否则断点落在页末。
 */
export function advanceWindowGap(
  window: LoadedMessageWindow,
  pageRoundIds: string[],
): string | null {
  const gapRoundId = window.gapAfterRoundId;
  const gapIndex = gapRoundId === null ? -1 : pageRoundIds.indexOf(gapRoundId);
  const newerRoundIds = gapIndex < 0 ? [] : pageRoundIds.slice(gapIndex + 1);
  if (newerRoundIds.length === 0) {
    return gapRoundId;
  }
  const residentRoundIds = new Set(loadedMessageRoundIds(window.messages));
  return newerRoundIds.some((roundId) => residentRoundIds.has(roundId))
    ? null
    : newerRoundIds.at(-1) ?? null;
}

/** 未落库或流式中的 round 的全部消息：与预算淘汰一致，按整轮保留而不拆开。 */
export function pinnedWindowRounds(messages: Message[]): Message[] {
  const pinnedRoundIds = new Set(
    messages.filter(isPinnedWindowMessage).map(messageWindowKey),
  );
  return messages.filter(
    (message) => pinnedRoundIds.has(messageWindowKey(message)),
  );
}

export function loadedMessageRoundIds(messages: Message[]): string[] {
  return [...new Set(messages.map(messageWindowKey).filter(Boolean))];
}

function groupMessagesForWindow(messages: Message[]): MessageWindowGroup[] {
  const groups: MessageWindowGroup[] = [];
  const byKey = new Map<string, MessageWindowGroup>();
  for (const message of messages) {
    const key = messageWindowKey(message);
    let group = byKey.get(key);
    if (!group) {
      group = { bytes: 0, key, messages: [], pinned: false };
      byKey.set(key, group);
      groups.push(group);
    }
    group.messages.push(message);
    group.bytes += estimateMessageBytes(message);
    group.pinned ||= isPinnedWindowMessage(message);
  }
  return groups;
}

export function messageWindowKey(message: Message): string {
  return message.round_id?.trim() || `message:${message.message_id}`;
}

export function isPinnedWindowMessage(message: Message): boolean {
  if (message.delivery_mode && message.delivery_mode !== "durable") {
    return true;
  }
  if (message.role === "user") {
    return Boolean(
      message.client_message_id &&
      message.client_message_id === message.message_id,
    );
  }
  return message.role === "assistant" && (
    message.is_complete === false ||
    message.stream_status === "pending" ||
    message.stream_status === "streaming"
  );
}

// 消息对象不可变（流式更新产生新对象），按身份缓存估算值；否则每个流式帧都要
// 对整个加载窗口逐条 JSON.stringify。WeakMap 随消息被回收自动释放。
const messageBytesCache = new WeakMap<Message, number>();

function estimateMessageBytes(message: Message): number {
  const cached = messageBytesCache.get(message);
  if (cached !== undefined) {
    return cached;
  }
  const bytes = measureMessageBytes(message);
  messageBytesCache.set(message, bytes);
  return bytes;
}

function measureMessageBytes(message: Message): number {
  try {
    // JS 字符串通常按 UTF-16 驻留；乘二比网络 JSON 大小更接近内存预算。
    return Math.max(JSON.stringify(message).length * 2, 256);
  } catch {
    return 4 * 1024;
  }
}
