// INPUT: authenticated desktop layout and eligible private chat mounts.
// OUTPUT: explicit routing between a delegated DM and the desktop-only DM.
// POS: never bind to the last mounted panel or pass credentials to the child.
import { invokeDesktopBridge } from "./desktop-bridge";

export interface AssistCommand {
  enabled?: boolean;
  launch?: boolean;
  op?: "submit" | "redirect" | "stop";
  id?: string;
  text?: string;
}

export function assistBridge(payload: Record<string, string>) {
  return invokeDesktopBridge<typeof payload, AssistCommand>("app.assist", payload);
}

/** A hidden panel keeps its chat and any running turn. A closed one starts over. */
export type AssistPanelState = "visible" | "hidden" | "closed";

type Target = { agent: string; dedicated: boolean };
const targets = new Map<string, Target>();
const observers = new Set<() => void>();
let host: { id: string; prepare: () => void } | undefined;
let selected: string | undefined;
let waiting = false;
let panel: AssistPanelState = "closed";

function notifyChange() {
  observers.forEach((notify) => notify());
}

export function registerAssistHost(id: string, prepare: () => void) {
  host = { id, prepare };
  notifyChange();
  return () => {
    if (host?.id !== id) return;
    host = undefined;
    selected = undefined;
    waiting = false;
    panel = "closed";
    notifyChange();
  };
}

export const getAssistPanel = () => panel;

export function setAssistPanel(state: AssistPanelState) {
  if (!host || panel === state) return;
  panel = state;
  notifyChange();
}

export function registerAssistTarget(binding: string, target: Target) {
  targets.set(binding, target);
  notifyChange();
  if (target.dedicated && waiting) {
    void launchAssist(true).catch(() => window.dispatchEvent(new Event("nexus-assist-failed")));
  }
  return () => {
    targets.delete(binding);
    if (selected === binding) {
      selected = undefined;
      void assistBridge({ op: "detach", binding }).catch(() => undefined);
    }
    notifyChange();
  };
}

export function subscribeAssist(notify: () => void) {
  observers.add(notify);
  return () => { observers.delete(notify); };
}

export const canLaunchAssist = () => Boolean(host);
export const isAssistSelected = (binding: string) => selected === binding;
export const hasAssistDelegate = () => [...targets.values()].filter((t) => !t.dedicated).length === 1;

export async function launchAssist(dedicated: boolean) {
  if (!host) return;
  // Setup starts with the click. The resumed launch of a new session belongs to the same click.
  if (!waiting) window.dispatchEvent(new Event("nexus-assist-opening"));
  // Showing a hidden panel returns to its own chat, which may still be working.
  const kept = panel === "hidden" && selected ? targets.get(selected) : undefined;
  const matches = kept && selected ? [[selected, kept] as const] :
    [...targets].filter(([, target]) => target.dedicated === dedicated);
  if (!matches.length && dedicated) {
    waiting = true;
    host.prepare();
    return;
  }
  waiting = false;
  if (matches.length !== 1) throw new Error("Missing or ambiguous Assist destination");
  const [binding, target] = matches[0];
  const owner = host;
  const result = await assistBridge({ op: "open", host: owner.id, binding, agent: target.agent });
  if (!result.enabled || host !== owner || !targets.has(binding)) {
    await assistBridge({ op: "detach", binding });
    throw new Error("Assist destination changed");
  }
  selected = binding;
}

export async function hideAssist() {
  if (host) await assistBridge({ op: "hide", binding: host.id });
}

export const isDedicatedAssistSelected = () => selected !== undefined && targets.get(selected)?.dedicated === true;
