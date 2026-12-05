/**
 * INPUT: 页面内写意图片段与结构化 MutationFailure effect 枚举。
 * OUTPUT: 长度前缀无碰撞意图锁键，以及删除/写恢复共用的保守三态分类。
 * POS: 前端纯恢复辅助原语；不发送请求、不持有状态，也不暴露 FailureCore 内部字段。
 */

export type MutationEffectLike = "accepted" | "committed" | "not_applied" | "unknown";

/** 长度前缀编码，避免路径/ID 含分隔符时的锁键碰撞；仅供当前页内互斥与恢复使用。 */
export function encodeIntentKey(parts: ReadonlyArray<string | number | boolean>): string {
  return parts.map((value) => {
    const normalized = String(value);
    return `${normalized.length}:${normalized}`;
  }).join("|");
}

/** 把服务端/传输 failure effect 映射为保守的删除恢复三态。 */
export function classifyDeletionEffect<TCommitted extends string>(
  effect: MutationEffectLike,
  committedKind: TCommitted,
): TCommitted | "not_applied" | "outcome_unknown" {
  if (effect === "committed") {
    return committedKind;
  }
  return effect === "not_applied" ? "not_applied" : "outcome_unknown";
}
