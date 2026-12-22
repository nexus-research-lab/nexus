// INPUT: dedicated owner-scoped DM key and native review events.
// OUTPUT: review dialog sharing the live session with the floating panel.
// POS: keep the controller mounted across navigation, mount visible UI only on review.
import { useEffect, useMemo, useState } from "react";

import { ConversationPresentationContext } from "@/features/conversation/shared/conversation-presentation";
import { useExecutionResource } from "@/features/conversation/shared/execution/use-execution-resource";
import { MAIN_AGENT_RUNTIME_KIND } from "@/hooks/settings/use-default-agent-runtime-kind";
import { isDedicatedAssistSelected } from "@/lib/desktop-bridge/assist";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiDialogBackdrop, UiDialogHeader, UiDialogPortal, UiDialogShell } from "@/shared/ui/dialog/dialog";
import { useAgentStore } from "@/store/agent";
import type { Agent } from "@/types/agent/agent";

import { useDmChatPanelModel } from "./panel/controller/use-dm-chat-panel-model";
import { DmChatPanelView } from "./panel/view/dm-chat-panel-view";

export default function DesktopAssistSession({ agentId, sessionKey }: { agentId: string; sessionKey: string }) {
  const agent = useAgentStore((s) => s.agents.find((a) => a.agent_id === agentId));
  const load = useAgentStore((s) => s.load_agents_from_server);
  useEffect(() => {
    if (!agent) void load();
  }, [agent, load]);
  return agent ? <PrivateChat agent={agent} sessionKey={sessionKey} /> : null;
}

function PrivateChat({ agent, sessionKey }: { agent: Agent; sessionKey: string }) {
  const { t } = useI18n();
  const [review, setReview] = useState(false);
  const executionResource = useExecutionResource({ sessionKey });
  const sessionIdentity = useMemo(() => ({
    agent_id: agent.agent_id, chat_type: "dm" as const, session_key: sessionKey,
  }), [agent.agent_id, sessionKey]);
  const model = useDmChatPanelModel({
    currentAgent: agent, sessionIdentity, desktopAssist: true, executionResource,
    layout: "desktop", runtimeKind: MAIN_AGENT_RUNTIME_KIND,
  });
  useEffect(() => {
    const show = () => setReview(isDedicatedAssistSelected());
    window.addEventListener("nexus-assist-review", show);
    return () => window.removeEventListener("nexus-assist-review", show);
  }, []);
  if (!review) return null;
  const close = () => setReview(false);
  return (
    <UiDialogPortal>
      <UiDialogBackdrop onClose={close}>
        <UiDialogShell size="xl" viewport="adaptive">
          <UiDialogHeader title={t("nav.desktop_assist")} subtitle={agent.name} onClose={close} />
          <ConversationPresentationContext.Provider value={{ personal: true, hideSystemEvents: true }}>
            <DmChatPanelView model={model} />
          </ConversationPresentationContext.Provider>
        </UiDialogShell>
      </UiDialogBackdrop>
    </UiDialogPortal>
  );
}
