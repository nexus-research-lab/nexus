/**
 * INPUT: 主窗口前台执行态、后台任务活动与一次性事件。
 * OUTPUT: Nexus 动态头像的状态到素材映射（视频、首帧静态图、循环或只播一次），以及当前应播放的状态。
 * POS: Nexus 状态视频头像的唯一状态表；纯数据与纯投影，不持有 React 状态、不读取资源。
 */

type NexusAvatarBaseState = "idle" | "working" | "making_something";
export type NexusAvatarCue = "waking" | "milestone_level_up";
export type NexusAvatarState = NexusAvatarBaseState | NexusAvatarCue;

export interface NexusAvatarClip {
  /** 视频首帧，视频就绪前、减少动效或播放失败时显示。 */
  poster: string;
  /** loop 一直循环；one_shot 播完一次回到当前基础状态。 */
  playback: "loop" | "one_shot";
  video: string;
}

const CLIP_ROOT = "/nexus/avatar";

function clip(name: string, playback: NexusAvatarClip["playback"]): NexusAvatarClip {
  return { playback, poster: `${CLIP_ROOT}/${name}.webp`, video: `${CLIP_ROOT}/${name}.mp4` };
}

// 素材目前只有白底亮色一套；深色主题沿用同一套白底素材。
export const NEXUS_AVATAR_CLIPS: Readonly<Record<NexusAvatarState, NexusAvatarClip>> = {
  idle: clip("idle", "loop"),
  working: clip("working", "loop"),
  making_something: clip("making_something", "loop"),
  waking: clip("waking", "one_shot"),
  milestone_level_up: clip("milestone_level_up", "one_shot"),
};

/** 主智能体默认头像标识；用户换成别的头像后不再播放 Nexus 吉祥物视频。 */
const NEXUS_AVATAR_ID = "nexus";

export function usesNexusMotionAvatar(isMain: boolean, avatar: string | null | undefined): boolean {
  const normalized = avatar?.trim();
  return isMain && (!normalized || normalized === NEXUS_AVATAR_ID);
}

/**
 * 前台在回复时打字；前台空闲但后台任务在跑时捧着光球做东西；其余（含等你确认）待机。
 */
export function resolveNexusAvatarBaseState({
  foreground,
  background,
}: {
  background: "waiting" | "working" | null;
  foreground: "waiting" | "working" | null | undefined;
}): NexusAvatarBaseState {
  if (foreground === "working") return "working";
  if (background === "working") return "making_something";
  return "idle";
}

/** 任务从未完成进入完成（ready / done）时庆祝一次；首次快照只建立基线，不庆祝。 */
export function findNewlyCompletedThread(
  previous: ReadonlyMap<string, string> | null,
  threads: ReadonlyArray<{ thread_id: string; status: string }>,
): boolean {
  if (!previous) return false;
  return threads.some((thread) => {
    if (thread.status !== "ready" && thread.status !== "done") return false;
    const before = previous.get(thread.thread_id);
    return before === "working" || before === "waiting_on_you" || before === "queued";
  });
}
