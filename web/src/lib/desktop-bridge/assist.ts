// INPUT: authenticated desktop layout and eligible private chat mounts.
// OUTPUT: explicit routing between a delegated DM and the desktop-only DM.
// POS: never bind to the last mounted panel or pass credentials to the child.
import { invokeDesktopBridge } from "./desktop-bridge";

export interface AssistCommand {
  enabled?: boolean;
  launch?: boolean;
  op?: "submit" | "stop";
  id?: string;
  text?: string;
}

export function assistBridge(payload: Record<string, string>) {
  return invokeDesktopBridge<typeof payload, AssistCommand>("app.assist", payload);
}

type Target = { agent: string; dedicated: boolean };
const targets = new Map<string, Target>();
const observers = new Set<() => void>();
let host: { id: string; prepare: () => void } | undefined;
let selected: string | undefined;
let waiting = false;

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
    notifyChange();
  };
}

export function registerAssistTarget(binding: string, target: Target) {
  targets.set(binding, target);
  notifyChange();
  if (target.dedicated && waiting) {
    waiting = false;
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
  const matches = [...targets].filter(([, target]) => target.dedicated === dedicated);
  if (!matches.length && dedicated) {
    waiting = true;
    host.prepare();
    return;
  }
  if (matches.length !== 1) throw new Error("Missing or ambiguous Assist destination");
  waiting = false;
  const [binding, target] = matches[0];
  const owner = host;
  const result = await assistBridge({ op: "open", host: owner.id, binding, agent: target.agent });
  if (!result.enabled || host !== owner || !targets.has(binding)) {
    await assistBridge({ op: "detach", binding });
    throw new Error("Assist destination changed");
  }
  selected = binding;
}

export const isDedicatedAssistSelected = () => selected !== undefined && targets.get(selected)?.dedicated === true;
