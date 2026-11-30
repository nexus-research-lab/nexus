import { useCallback, useMemo, useRef, useState } from "react";

import { getInitialAgentOptions } from "@/config/runtime-options";
import { buildCreateAgentMutationParams } from "@/features/agents/options/agent-options-mutation";
import { buildAgentOptionsCreateSource } from "@/features/agents/options/agent-options-editor-model";
import type { AgentOptionsDialogState } from "@/features/agents/options/dialog/agent-options-dialog-model";
import { loadHumationAvatars } from "@/shared/lib/humation/humation-avatar-loader";
import type {
  AgentIdentityDraft,
  AgentNameValidationResult,
  AgentOptions,
  CreateAgentParams,
} from "@/types/agent/agent";

type ContactAgentEditorState =
  | {kind: "closed"}
  | {kind: "create"; avatar: string};

interface UseContactAgentEditorOptions {
  createAgent: (params: CreateAgentParams) => Promise<string>;
  validateAgentName: (name: string) => Promise<AgentNameValidationResult>;
}

export function useContactAgentEditor({
  createAgent,
  validateAgentName,
}: UseContactAgentEditorOptions) {
  const [state, setState] = useState<ContactAgentEditorState>({kind: "closed"});
  // 打开/关闭各自推进代次；素材加载完成前已关闭或重新打开时，旧加载结果不得打开弹窗。
  const openGenerationRef = useRef(0);
  const dialogState = useMemo(
    () => buildContactAgentDialogState(state),
    [state],
  );

  const save = useCallback(async (
    title: string,
    options: AgentOptions,
    identity: AgentIdentityDraft,
  ) => {
    if (state.kind !== "create") {
      return;
    }
    await createAgent(buildCreateAgentMutationParams(title, options, identity));
  }, [createAgent, state]);

  const validateName = useCallback(
    (name: string) => validateAgentName(name),
    [validateAgentName],
  );
  const openCreate = useCallback(() => {
    const generation = ++openGenerationRef.current;
    void loadHumationAvatars()
      .then((humation) => humation.getRandomHumationAvatar(), () => "")
      .then((avatar) => {
        if (generation === openGenerationRef.current) {
          setState({kind: "create", avatar});
        }
      });
  }, []);
  const close = useCallback(() => {
    openGenerationRef.current += 1;
    setState({kind: "closed"});
  }, []);

  return {
    dialogState,
    openCreate,
    close,
    save,
    validateName,
  };
}

function buildContactAgentDialogState(
  state: ContactAgentEditorState,
): AgentOptionsDialogState {
  switch (state.kind) {
    case "closed":
      return {kind: "closed"};
    case "create":
      return buildAgentOptionsCreateSource(getInitialAgentOptions(), state.avatar);
  }
}
