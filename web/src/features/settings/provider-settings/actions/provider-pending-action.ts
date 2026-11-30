/**
 * INPUT: Provider 设置内的写命令种类与目标模型。
 * OUTPUT: 进行中动作判别联合，以及绑定该联合的单飞命令执行器类型。
 * POS: Provider 设置唯一互斥入口的动作协议；锁实现复用 shared/lib/react/use-pending-command。
 */
import type { RunPendingCommand } from "@/shared/lib/react/use-pending-command";

export type ProviderPendingAction =
  | { kind: "save-provider" }
  | { kind: "toggle-provider" }
  | { kind: "clear-provider-key" }
  | { kind: "delete-provider" }
  | { kind: "fetch-models" }
  | { kind: "add-model"; modelId: string }
  | { kind: "delete-model"; modelId: string }
  | { kind: "test-provider" }
  | { kind: "test-model"; modelId: string }
  | { kind: "toggle-model"; modelId: string }
  | { kind: "set-default-model"; modelId: string }
  | { kind: "save-model-options"; modelId: string };

export type RunProviderCommand = RunPendingCommand<ProviderPendingAction>;
