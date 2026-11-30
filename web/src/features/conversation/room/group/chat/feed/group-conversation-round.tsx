/**
 * INPUT: Room feed 节点、Agent 目录、权限与交互回调。
 * OUTPUT: Agent 执行卡、普通 root 轮次，或保持索引估高的未加载测量边界。
 * POS: Group feed 单节点的唯一渲染分派入口。
 */
import { useMemo, type Ref } from "react";

import { MessageItem } from "@/features/conversation/shared/message/item/message-item";

import { hasRoomAgentRoundEntries } from "../../round/round-agent-model";
import { GroupRoundCardGroup } from "../../thread/round-card/group-round-card-group";
import {
  resolveRoundAgent,
  type GroupConversationRoundRenderer,
  type GroupConversationRoundState,
} from "./group-conversation-feed-model";

interface GroupConversationRoundProps {
  measureRef?: Ref<HTMLDivElement>;
  renderer: GroupConversationRoundRenderer;
  state: GroupConversationRoundState;
}

export function GroupConversationRound({
  measureRef,
  renderer,
  state,
}: GroupConversationRoundProps) {
  const {
    index,
    isLoaded,
    messages,
    pendingPermissions,
    pendingSlots,
    roomAgentExecutionStates,
    rootRoundId,
    roundId,
  } = state;
  const hasRoomEntries = hasRoomAgentRoundEntries(
    messages,
    pendingSlots,
    pendingPermissions,
    roomAgentExecutionStates,
  );

  return (
    <div
      ref={measureRef}
      className="nexus-chat-round relative"
      data-index={measureRef ? index : undefined}
      data-conversation-round-id={roundId}
      data-conversation-root-round-id={
        rootRoundId === roundId ? undefined : rootRoundId
      }
      data-conversation-round-index={index}
    >
      {!isLoaded ? null : hasRoomEntries ? (
        <GroupRoundCardGroup
          agentAvatarMap={renderer.agentAvatarMap}
          agentNameMap={renderer.agentNameMap}
          messages={messages}
          onOpenAgentContact={renderer.onOpenAgentContact}
          onOpenSubagentTask={renderer.onOpenSubagentTask}
          onOpenWorkspaceFile={renderer.onOpenWorkspaceFile}
          onPermissionResponse={renderer.onPermissionResponse}
          onStopAgentRound={renderer.onStopAgentRound}
          pendingPermissions={pendingPermissions}
          pendingSlots={pendingSlots}
          roomAgentExecutionStates={roomAgentExecutionStates}
          roundId={rootRoundId}
          stoppingAgentRoundIds={renderer.stoppingAgentRoundIds}
        />
      ) : (
        <StandaloneConversationRound renderer={renderer} state={state} />
      )}
    </div>
  );
}

function StandaloneConversationRound({
  renderer,
  state,
}: Pick<GroupConversationRoundProps, "renderer" | "state">) {
  const agent = resolveRoundAgent(state.messages, renderer);
  const { agentAvatarMap, agentNameMap } = renderer;
  // 内联目录对象会击穿 memo(MessageItem)，让流式输出期间所有历史轮次随父级重渲染。
  const agentMentionDirectory = useMemo(
    () => ({ avatars: agentAvatarMap, names: agentNameMap }),
    [agentAvatarMap, agentNameMap],
  );
  return (
    <MessageItem
      animateEntry={false}
      compact={renderer.compact ?? false}
      currentAgentAvatar={agent.avatar}
      currentAgentName={agent.name}
      agentMentionDirectory={agentMentionDirectory}
      isLastRound={state.isLast}
      messages={state.messages}
      onOpenAgentContact={renderer.onOpenAgentContact}
      onOpenSubagentTask={renderer.onOpenSubagentTask}
      onOpenWorkspaceFile={renderer.onOpenWorkspaceFile}
      onPermissionResponse={renderer.onPermissionResponse}
      pendingPermissions={state.pendingPermissions}
      roundId={state.rootRoundId}
      workspaceAgentId={agent.id}
    />
  );
}
