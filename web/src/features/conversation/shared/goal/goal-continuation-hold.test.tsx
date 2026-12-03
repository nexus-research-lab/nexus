// INPUT: Current Room membership, owner and host takeover settings plus locale changes.
// OUTPUT: Evidence that continuation explanations localize without depending on member permission tiers.
// POS: Pure hold policy tests; no Goal mutation or runtime is started.
import { describe, expect, it } from "vitest";
import { ROOM_GOAL_MEMBERS } from "@/features/conversation/room/group/chat/room-goal.test-support";
import { goalContinuationHoldForRoomTarget } from "./goal-continuation-hold";
import { goalTestI18n } from "./goal.test-support";

describe("Goal continuation holds", () => {
  it.each(["en", "zh"] as const)("preserves target and host takeover rules in %s", (locale) => {
    const { t } = goalTestI18n(locale);
    expect(goalContinuationHoldForRoomTarget([], "", false, t)).toBeNull();
    expect(goalContinuationHoldForRoomTarget([ROOM_GOAL_MEMBERS[1]], "", true, t)).toBeNull();
    expect(goalContinuationHoldForRoomTarget(ROOM_GOAL_MEMBERS, "alpha", false, t)).toBeNull();
    expect(goalContinuationHoldForRoomTarget(ROOM_GOAL_MEMBERS, "beta", false, t)).toBeNull();
    expect(goalContinuationHoldForRoomTarget(ROOM_GOAL_MEMBERS, "missing", false, t)?.label).toBe(t("goal.hold_owner_label"));
    expect(goalContinuationHoldForRoomTarget(ROOM_GOAL_MEMBERS, "", true, t)?.label).toBe(t("goal.hold_target_label"));
  });
});
