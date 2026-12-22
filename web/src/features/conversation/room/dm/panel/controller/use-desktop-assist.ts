// INPUT: committed private conversation state and origin-checked desktop wakeups.
// OUTPUT: one correlated response projection, no transcript or tool payloads.
// POS: macOS text companion transport adapter for the existing DM runtime.
import { useContext, useLayoutEffect, useRef } from "react";

import { getDesktopPlatform } from "@/config/desktop-runtime";
import { isMainAgent } from "@/config/runtime-options";
import { assistBridge, setAssistBinding, type AssistCommand } from "@/lib/desktop-bridge/assist";
import { AUTH_CONTEXT } from "@/shared/auth/auth-context";
import { generateUuid } from "@/shared/lib/uuid";
import type { Agent } from "@/types/agent/agent";
import type { UseAgentConversationReturn } from "@/types/agent/agent-conversation";

type Chat = Pick<UseAgentConversationReturn,
  "messages" | "send_message" | "enqueue_input_queue_message" | "is_loading" |
  "is_session_loading" | "history_gap_after_round_id" | "stop_generation" | "input_queue_items">;

interface Pending {
  id: string;
  message?: string;
  last?: string;
  stop: boolean;
  interrupted?: boolean;
}

export function useDesktopAssist(key: string | null, agent: Pick<Agent, "agent_id" | "name">, chat: Chat) {
  const auth = useContext(AUTH_CONTEXT)?.status;
  const owner = auth?.authenticated ? auth.user_id || auth.control_user_id || auth.username || "local" : null;
  const { agent_id: agentId, name } = agent;
  const latest = useRef(chat);
  const refresh = useRef<(() => void) | null>(null);
  useLayoutEffect(() => { latest.current = chat; refresh.current?.(); }, [chat]);

  useLayoutEffect(() => {
    if (!key || !owner || !agentId || getDesktopPlatform() !== "macos") return;
    const binding = generateUuid();
    let active = true;
    let pending: Pending | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const detach = () => {
      if (!active) return;
      active = false;
      clearTimeout(deadline);
      refresh.current = null;
      setAssistBinding(binding, false);
      window.removeEventListener("nexus-assist-wake", wake);
      window.removeEventListener("pagehide", detach);
      void assistBridge({ op: "detach", binding }).catch(() => undefined);
    };
    const publish = (state: "progress" | "result" | "failure", text: string) => {
      if (!pending || !active) return;
      const id = pending.id;
      const excerpt = Array.from(text).slice(-1200).join("");
      if (state === "progress" && pending.last === excerpt) return;
      pending.last = excerpt;
      if (state !== "progress") { pending = undefined; clearTimeout(deadline); }
      void assistBridge({ op: "update", binding, id, state, text: excerpt }).catch(detach);
    };
    const project = () => {
      if (!pending?.message) return;
      const current = latest.current;
      const user = current.messages.find((m) => m.role === "user" && m.session_key === key &&
        m.client_message_id === pending?.message);
      if (!user || !user.round_id || user.round_id === pending.message) return;
      const answer = current.messages.findLast((m) => m.role === "assistant" &&
        m.session_key === key && m.round_id === user.round_id && !m.parent_tool_use_id);
      if (answer?.role === "assistant") {
        const text = answer.content.flatMap((c) => c.type === "text" ? [c.text] : []).join("");
        const status = answer.stream_status;
        if (status === "error" || status === "cancelled" || answer.result_summary?.is_error) {
          publish("failure", status === "cancelled" ? "已中断" : "本轮未完成，请在 Nexus 核对");
          return;
        }
        if (answer.result_summary || status === "done" || (answer.is_complete && answer.stop_reason === "end_turn")) {
          publish("result", text || "请在 Nexus 查看本轮结果");
          return;
        }
        if (text && !pending.stop) publish("progress", text);
      }
      if (pending?.stop && !pending.interrupted) {
        if (current.messages.findLast((m) => m.role === "user")?.round_id !== user.round_id) {
          publish("failure", "会话已变化，请在 Nexus 核对停止状态");
          return;
        }
        pending.interrupted = true;
        current.stop_generation();
        publish("progress", "已请求停止，等待会话确认");
      }
    };
    const handle = ({ op, text, id }: AssistCommand) => {
      if (!active || !id) return;
      if (op === "stop" && pending?.id === id) {
        pending.stop = true;
        project();
        return;
      }
      if (op !== "submit" || !text?.trim()) return;
      if (pending) {
        void assistBridge({ op: "update", binding, id, state: "failure",
          text: "上一轮尚未结束，请在 Nexus 核对" }).catch(detach);
        return;
      }
      const request: Pending = { id, stop: false };
      pending = request;
      const current = latest.current;
      if (current.is_loading || current.is_session_loading || current.history_gap_after_round_id ||
          current.input_queue_items.length) {
        publish("failure", "会话正在处理其他输入或加载历史，请在 Nexus 查看");
        return;
      }
      deadline = setTimeout(() => publish("failure", "尚未确认本轮结果，请在 Nexus 核对，勿重复发送"), 180000);
      const onPrepared = (message: string) => { request.message = message; };
      const submission = isMainAgent(agentId)
        ? current.enqueue_input_queue_message(text, "queue", [], [], true, onPrepared)
        : current.send_message(text, { onPrepared });
      void submission.then(() => {
        if (active && pending === request) project();
      }).catch(() => {
        if (pending === request) publish("failure", "未确认发送结果，请在 Nexus 核对，勿重复发送");
      });
    };
    function wake() {
      void assistBridge({ op: "take", binding }).then(handle).catch(detach);
    }
    refresh.current = project;
    window.addEventListener("nexus-assist-wake", wake);
    window.addEventListener("pagehide", detach);
    void assistBridge({ op: "bind", binding, agent: name || agentId }).then(({ enabled }) => {
      if (!enabled) detach();
      else if (active) setAssistBinding(binding, true);
    }).catch(detach);
    return detach;
  }, [key, owner, agentId, name]);
}
