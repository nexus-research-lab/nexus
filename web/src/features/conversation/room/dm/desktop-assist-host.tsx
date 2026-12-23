// INPUT: authenticated app lifetime, global shortcut and sidebar requests.
// OUTPUT: one private assistant session per owner and main agent, created on demand.
// POS: independent of the foreground route, project panels and room subscriptions.
import { lazy, Suspense, useContext, useLayoutEffect, useState } from "react";

import { getDesktopPlatform } from "@/config/desktop-runtime";
import { getDefaultAgentId } from "@/config/runtime-options";
import { buildSessionKey } from "@/lib/conversation/session-key";
import { assistBridge, launchAssist, registerAssistHost } from "@/lib/desktop-bridge/assist";
import { AUTH_CONTEXT } from "@/shared/auth/auth-context";
import { generateUuid } from "@/shared/lib/uuid";

const Session = lazy(() => import("./desktop-assist-session"));

export function DesktopAssistHost() {
  const status = useContext(AUTH_CONTEXT)?.status;
  if (!status?.authenticated || getDesktopPlatform() !== "macos") return null;
  const owner = status.user_id || status.control_user_id || status.username ||
    (!status.auth_required ? "local" : null);
  const agentId = getDefaultAgentId();
  if (!owner || !agentId) return null;
  const scope = JSON.stringify([status.organization_id, owner, agentId]);
  return <AuthenticatedHost key={scope} scope={scope} agentId={agentId} />;
}

function AuthenticatedHost({ scope, agentId }: { scope: string; agentId: string }) {
  const [sessionKey, setSessionKey] = useState<string>();
  useLayoutEffect(() => {
    const binding = generateUuid();
    let active = true;
    let unregister: (() => void) | undefined;
    const failed = () => {
      if (active) window.dispatchEvent(new Event("nexus-assist-failed"));
    };
    const open = () => { void launchAssist(true).catch(failed); };
    const prepare = () => {
      // Stable across restarts and port changes. Only the backend authenticates the owner.
      void crypto.subtle.digest("SHA-256", new TextEncoder().encode(scope)).then((bytes) => {
        if (!active) return;
        const suffix = Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
        setSessionKey(buildSessionKey({
          channel: "ws", chat_type: "dm", agent_id: agentId, ref: "desktop-assist-" + suffix,
        }));
      }).catch(failed);
    };
    const close = () => {
      if (!active) return;
      active = false;
      unregister?.();
      window.removeEventListener("nexus-assist-launch", open);
      window.removeEventListener("pagehide", close);
      void assistBridge({ op: "unregister", binding }).catch(() => undefined);
    };
    window.addEventListener("pagehide", close);
    void assistBridge({ op: "register", binding }).then(({ enabled, launch }) => {
      if (!active || !enabled) return;
      unregister = registerAssistHost(binding, prepare);
      window.addEventListener("nexus-assist-launch", open);
      if (launch) open();
    }).catch(close);
    return close;
  }, [agentId, scope]);
  return sessionKey ? (
    <Suspense fallback={null}><Session agentId={agentId} sessionKey={sessionKey} /></Suspense>
  ) : null;
}
