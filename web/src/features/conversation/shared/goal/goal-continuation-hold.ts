/**
 * INPUT: 领域已验证的目标成员、群主接管开关与当前翻译器。
 * OUTPUT: DM/Room 共用的本地化 Goal 续跑约束；姓名沿当前目录显示，不暴露内部身份。
 * POS: Goal continuation 展示纯模型；不重建服务端运行状态或创建权限。
 */
import type { I18nContextValue } from "@/shared/i18n/i18n-context";
import type { Agent } from "@/types/agent/agent";

export interface GoalContinuationHold {
  detail: string;
  label: string;
}

export function goalContinuationHoldForRoomTarget(
  roomMembers: Agent[],
  leadAgentId: string | null | undefined,
  roomHostAutoReplyEnabled: boolean,
  t: I18nContextValue["t"],
): GoalContinuationHold | null {
  const targetAgent = resolveGoalContinuationTargetAgent(
    roomMembers,
    leadAgentId,
  );
  // 负责人明确时由其自行续跑；Plan 不再是可保存档位，不按成员权限暂停。
  if (targetAgent) {
    return null;
  }
  if (roomMembers.length <= 1) {
    return null;
  }
  if (!roomHostAutoReplyEnabled) {
    return {
      detail: t("goal.hold_owner_detail"),
      label: t("goal.hold_owner_label"),
    };
  }
  return {
    detail: t("goal.hold_target_detail"),
    label: t("goal.hold_target_label"),
  };
}

function resolveGoalContinuationTargetAgent(
  roomMembers: Agent[],
  leadAgentId: string | null | undefined,
): Agent | null {
  if (roomMembers.length === 1) {
    return roomMembers[0] ?? null;
  }
  const normalizedLeadAgentId = leadAgentId?.trim();
  if (!normalizedLeadAgentId) {
    return null;
  }
  return roomMembers.find((agent) => agent.agent_id === normalizedLeadAgentId) ?? null;
}
