// INPUT: committed private conversation state and origin-checked desktop wakeups.
// OUTPUT: one correlated response projection, no transcript or tool payloads.
// POS: macOS text companion transport adapter for the existing DM runtime.
import { useContext, useLayoutEffect, useRef } from "react";

import { getDesktopPlatform } from "@/config/desktop-runtime";
import { isMainAgent } from "@/config/runtime-options";
import { RequestAcceptanceUnknownError } from "@/hooks/agent/actions/use-pending-request-acks";
import { getSessionRuntimeSettingsApi } from "@/lib/api/conversation/session-api";
import { assistBridge, isAssistSelected, registerAssistTarget, type AssistCommand } from "@/lib/desktop-bridge/assist";
import { AUTH_CONTEXT } from "@/shared/auth/auth-context";
import { captureAuthOwnerScopeGeneration, isAuthOwnerScopeGenerationCurrent } from "@/shared/auth/auth-owner-generation";
import { generateUuid } from "@/shared/lib/uuid";
import type { Agent } from "@/types/agent/agent";
import type { UseAgentConversationReturn } from "@/types/agent/agent-conversation";

type Chat = Pick<UseAgentConversationReturn,
  "live_round_ids" | "pending_permissions" | "session_key" | "ws_state" | "messages" | "send_message" | "enqueue_input_queue_message" | "is_loading" |
  "is_session_loading" | "history_gap_after_round_id" | "stop_generation" | "input_queue_items">;

interface Pending {
  id: string;
  message?: string;
  last?: string;
  stop: boolean;
  interrupted?: boolean;
}

export function useDesktopAssist(key: string | null, agent: Pick<Agent, "agent_id" | "name">, chat: Chat, dedicated = false, missingDefault = false) {
  const auth = useContext(AUTH_CONTEXT)?.status;
  const owner = auth?.authenticated ? auth.user_id || auth.control_user_id || auth.username || "local" : null;
  const { agent_id: agentId, name } = agent;
  const latest = useRef(chat);
  const needsModel = useRef(missingDefault);
  useLayoutEffect(() => { needsModel.current = missingDefault; }, [missingDefault]);
  const refresh = useRef<(() => void) | null>(null);
  useLayoutEffect(() => { latest.current = chat; refresh.current?.(); }, [chat]);

  useLayoutEffect(() => {
    if (!key || !owner || !agentId || getDesktopPlatform() !== "macos") return;
    const binding = generateUuid();
    const generation = captureAuthOwnerScopeGeneration();
    let active = true;
    let pending: Pending | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const unregister = registerAssistTarget(binding, {
      agent: dedicated ? "Nexus Assist · " + (name || agentId) : name || agentId,
      dedicated,
    });
    const detach = () => {
      if (!active) return;
      active = false;
      clearTimeout(deadline);
      refresh.current = null;
      unregister();
      window.removeEventListener("nexus-assist-wake", wake);
      window.removeEventListener("pagehide", detach);
    };
    const watch = (request: Pending, milliseconds: number) => {
      clearTimeout(deadline);
      deadline = setTimeout(() => {
        if (pending !== request) return;
        publish("failure", request.stop ? "未确认停止，请在 Nexus 核对本轮状态" :
          "尚未收到本轮结果，请在 Nexus 检查模型和待处理消息，勿重复发送");
      }, milliseconds);
    };
    const publish = (state: "progress" | "result" | "failure", text: string) => {
      if (!pending || !active) return;
      const id = pending.id;
      const excerpt = Array.from(text).slice(-1200).join("");
      if (state === "progress" && pending.last === excerpt) return;
      pending.last = excerpt;
      if (state !== "progress") { pending = undefined; clearTimeout(deadline); }
      else if (!pending.stop) watch(pending, 180000);
      void assistBridge({ op: "update", binding, id, state, text: excerpt }).catch(detach);
    };
    const project = () => {
      if (!pending?.message || !isAuthOwnerScopeGenerationCurrent(generation)) return;
      const current = latest.current;
      if (current.session_key !== key) return;
      if (current.ws_state !== "connected") {
        publish("progress", "连接中断，正在等待原会话结果，请勿重发");
        return;
      }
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
        // A completed assistant message may only announce the next tool call.
        const finished = answer.stop_reason !== "tool_use" && !current.live_round_ids.includes(user.round_id) &&
          (status === "done" || (answer.is_complete && answer.stop_reason === "end_turn"));
        if (answer.result_summary || finished) {
          if (text.trim()) publish("result", text);
          else publish("failure", "本轮没有返回文字，请在 Nexus 核对执行结果");
          return;
        }
        if (text && !pending.stop && !current.pending_permissions.length) publish("progress", text);
      }
      if (current.pending_permissions.length && !pending.stop) {
        publish("progress", "需要确认，请在 Nexus 中查看并决定");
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
    const handle = async ({ op, text, id }: AssistCommand) => {
      if (!active || !id || !isAssistSelected(binding) || !isAuthOwnerScopeGenerationCurrent(generation)) return;
      if (op === "stop" && pending?.id === id) {
        if (pending.stop) return;
        pending.stop = true;
        watch(pending, 10000);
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
      watch(request, 30000);
      if (needsModel.current) {
        // A session override may still be valid without a global default.
        const settings = await getSessionRuntimeSettingsApi(key).catch(() => null);
        if (!active || pending !== request || !isAuthOwnerScopeGenerationCurrent(generation)) return;
        if (request.stop || !isAssistSelected(binding)) {
          publish("failure", "已取消发送");
          return;
        }
        if (!settings?.model || !settings.provider) {
          publish("failure", "未配置聊天模型，消息未发送。请在 Nexus 设置 → 提供商中启用模型，再到默认模型中选择聊天模型。");
          return;
        }
      }
      const current = latest.current;
      if (current.session_key !== key || current.ws_state !== "connected") {
        publish("failure", "私聊尚未连接，消息未发送");
        return;
      }
      if (current.is_loading || current.live_round_ids.length || current.pending_permissions.length ||
          current.is_session_loading || current.history_gap_after_round_id ||
          current.input_queue_items.length) {
        publish("failure", "会话正在处理其他输入或加载历史，请在 Nexus 查看");
        return;
      }
      const onPrepared = (message: string) => { request.message = message; };
      try {
        if (isMainAgent(agentId)) await current.enqueue_input_queue_message(text, "queue", [], [], true, onPrepared);
        else await current.send_message(text, { onPrepared });
        if (active && pending === request) project();
      } catch (error: unknown) {
        if (!active || pending !== request) return;
        if (error instanceof RequestAcceptanceUnknownError && request.message) {
          publish("progress", "未确认是否受理，正在核对原会话，请勿重发");
          project();
          return;
        }
        publish("failure", "本轮发送未完成，请在 Nexus 核对");
      }
    };
    function wake() {
      if (!isAssistSelected(binding)) return;
      void assistBridge({ op: "take", binding }).then(handle).catch(detach);
    }
    refresh.current = project;
    window.addEventListener("nexus-assist-wake", wake);
    window.addEventListener("pagehide", detach);
    return detach;
  }, [key, owner, agentId, name, dedicated]);
}
