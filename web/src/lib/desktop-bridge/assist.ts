// INPUT: authenticated desktop view, one active DM binding.
// OUTPUT: native launch availability and scoped text commands.
// POS: application-specific bridge, never forwards runtime tokens.
import { invokeDesktopBridge } from "./desktop-bridge";

export interface AssistCommand {
  enabled?: boolean;
  op?: "submit" | "stop";
  id?: string;
  text?: string;
}

export function assistBridge(payload: Record<string, string>) {
  return invokeDesktopBridge<typeof payload, AssistCommand>("app.assist", payload);
}

const bindings = new Set<string>();
const observers = new Set<() => void>();

export function setAssistBinding(binding: string, active: boolean) {
  if (active) bindings.add(binding);
  else bindings.delete(binding);
  observers.forEach((notify) => notify());
}

export function subscribeAssist(notify: () => void) {
  observers.add(notify);
  return () => { observers.delete(notify); };
}

export const canLaunchAssist = () => bindings.size === 1;
