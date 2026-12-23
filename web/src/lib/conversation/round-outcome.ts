import type { Message, ResultSummary } from "@/types/conversation/message/entity";

import { isUnconfirmedInterruption } from "./message-protocol";

export const HOST_RUN_OUTCOME_SUBTYPE = "host_run_outcome";

export type RoundOutcome = "complete" | "stopped" | "error" | "unconfirmed";

/** 已确认的中断优先于通用错误标记，合成摘要只能结束运行态。 */
export function resultSummaryStatus(summary: ResultSummary): "cancelled" | "done" | "error" {
  if (isUnconfirmedInterruption(summary)) return "done";
  if (summary.subtype === "interrupted") return "cancelled";
  return summary.subtype === "error" || summary.is_error ? "error" : "done";
}

/** 只读运行结果与宿主收尾事件。一次 assistant 输出结束后，整轮仍可能继续。 */
export function findRoundOutcome(messages: readonly Message[]): RoundOutcome | undefined {
  let unconfirmed: RoundOutcome | undefined;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const outcome = readMessageRoundOutcome(messages[index]);
    if (outcome === "unconfirmed") {
      unconfirmed = outcome;
    } else if (outcome) {
      return outcome;
    }
  }
  return unconfirmed;
}

export function readMessageRoundOutcome(message: Message): RoundOutcome | undefined {
  if (message.role === "system" && message.metadata?.subtype === HOST_RUN_OUTCOME_SUBTYPE) {
    switch (message.metadata.outcome) {
      case "stopped": return "stopped";
      case "failed": return "error";
      case "quiet": return "complete";
    }
  }
  if (message.role !== "assistant" || message.delivery_mode === "ephemeral") return;
  const summary = message.result_summary;
  const unconfirmed = isUnconfirmedInterruption(summary);
  if (summary && !unconfirmed) {
    const status = resultSummaryStatus(summary);
    if (status === "cancelled") return "stopped";
    return status === "error" ? "error" : "complete";
  }
  if (message.round_terminal_status === "interrupted") return "stopped";
  if (message.round_terminal_status === "error") return "error";
  if (message.round_terminal_status === "finished") return "complete";
  // 历史读取会为已离开运行态、但缺少终态记录的轮次补这条摘要。
  if (unconfirmed) return "unconfirmed";
}
