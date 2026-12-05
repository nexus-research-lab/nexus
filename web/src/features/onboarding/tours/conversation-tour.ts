import type { I18nContextValue } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { OnboardingTourDefinition, OnboardingTourStep } from "@/features/onboarding/tour/tour-contract";

export const CONVERSATION_TOUR_ANCHORS = {
  composer: "conversation-composer",
  empty_create: "conversation-empty-create",
  feed: "conversation-feed",
  header: "conversation-header",
  history_menu: "conversation-history-menu",
  member_manage: "conversation-member-manage",
  session_switcher: "conversation-session-switcher",
  tab_chat: "conversation-tab-chat",
  tab_workspace: "conversation-tab-workspace",
} as const;

export const DM_CONVERSATION_TOUR_ID = "dm-conversation";
export const ROOM_CONVERSATION_TOUR_ID = "room-conversation";
export const ROOM_EMPTY_CONVERSATION_TOUR_ID = "room-empty-conversation";

type StepSpec = readonly [
  id: string,
  title: TranslationKey,
  description: TranslationKey,
  target: string,
  placement: OnboardingTourStep["placement"],
];

function buildSteps(
  t: I18nContextValue["t"],
  intro: { description: TranslationKey; image: string; title: TranslationKey },
  specs: readonly StepSpec[],
): OnboardingTourStep[] {
  return [
    { id: "intro", title: t(intro.title), description: t(intro.description), image: intro.image, placement: "center" },
    ...specs.map(([id, title, description, target, placement]) => ({
      id, title: t(title), description: t(description), target, placement,
    })),
  ];
}

const SHARED_SESSION_STEP: StepSpec = ["session-switcher", "room.tour_session_title", "room.tour_session_description", CONVERSATION_TOUR_ANCHORS.session_switcher, "bottom"];
const SHARED_MEMBER_STEP: StepSpec = ["member-manage", "room.members", "room.tour_member_manage_description", CONVERSATION_TOUR_ANCHORS.member_manage, "bottom"];
const SHARED_HISTORY_STEP: StepSpec = ["history-menu", "room.history", "room.tour_history_description", CONVERSATION_TOUR_ANCHORS.history_menu, "bottom"];
const SHARED_WORKSPACE_STEP: StepSpec = ["workspace-tab", "workbench.panel_label", "room.tour_tab_workspace_description", CONVERSATION_TOUR_ANCHORS.tab_workspace, "bottom"];

export function buildDmConversationTour(t: I18nContextValue["t"]): OnboardingTourDefinition {
  return {
    id: DM_CONVERSATION_TOUR_ID,
    steps: buildSteps(
      t,
      { title: "room.tour_dm_intro_title", description: "room.tour_dm_intro_description", image: "/nexus/stickers/guide-dm.png" },
      [
        SHARED_SESSION_STEP,
        SHARED_HISTORY_STEP,
        SHARED_WORKSPACE_STEP,
        ["feed", "room.tour_dm_feed_title", "room.tour_dm_feed_description", CONVERSATION_TOUR_ANCHORS.feed, "right"],
        ["composer", "room.tour_dm_composer_title", "room.tour_dm_composer_description", CONVERSATION_TOUR_ANCHORS.composer, "top"],
      ],
    ),
  };
}

export function buildRoomConversationTour(t: I18nContextValue["t"]): OnboardingTourDefinition {
  return {
    id: ROOM_CONVERSATION_TOUR_ID,
    steps: buildSteps(
      t,
      { title: "room.empty_group_tag", description: "room.tour_group_intro_description", image: "/nexus/stickers/guide-room.png" },
      [
        SHARED_SESSION_STEP,
        SHARED_MEMBER_STEP,
        SHARED_HISTORY_STEP,
        SHARED_WORKSPACE_STEP,
        ["feed", "room.tour_group_feed_title", "room.tour_group_feed_description", CONVERSATION_TOUR_ANCHORS.feed, "right"],
        ["composer", "room.tour_dm_composer_title", "room.tour_group_composer_description", CONVERSATION_TOUR_ANCHORS.composer, "top"],
      ],
    ),
  };
}

export function buildRoomEmptyConversationTour(t: I18nContextValue["t"]): OnboardingTourDefinition {
  return {
    id: ROOM_EMPTY_CONVERSATION_TOUR_ID,
    steps: buildSteps(
      t,
      { title: "room.tour_group_empty_intro_title", description: "room.tour_group_empty_intro_description", image: "/nexus/stickers/guide-room.png" },
      [
        SHARED_SESSION_STEP,
        SHARED_MEMBER_STEP,
        SHARED_HISTORY_STEP,
        SHARED_WORKSPACE_STEP,
        ["create", "room.tour_group_empty_create_title", "room.tour_group_empty_create_description", CONVERSATION_TOUR_ANCHORS.empty_create, "right"],
      ],
    ),
  };
}
