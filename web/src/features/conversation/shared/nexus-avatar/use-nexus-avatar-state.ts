/**
 * INPUT: 主窗口 DM 的 Room ID、全局 Room 活动快照、主窗口后台任务快照与系统减少动效偏好。
 * OUTPUT: Nexus 动态头像当前播放的状态与一次性片段播完的回调。
 * POS: Nexus 状态视频头像的状态机；基础状态由前台/后台活动派生，醒来（每次打开应用一次）与任务完成庆祝是覆盖其上的一次性片段。
 */
"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useResidentThreads } from "@/features/conversation/shared/resident-threads/resident-threads-resource";
import { getThreadsActivity } from "@/features/conversation/shared/resident-threads/resident-thread-model";
import { useRoomActivity } from "@/features/home/room-activity-resource";
import { usePrefersReducedMotion } from "@/shared/lib/react/use-prefers-reduced-motion";

import {
  findNewlyCompletedThread,
  resolveNexusAvatarBaseState,
  type NexusAvatarCue,
  type NexusAvatarState,
} from "./nexus-avatar-clips";

const MAIN_SCOPE = { kind: "main" } as const;

// 醒来只在本次打开应用后第一次出现头像时播放；空态头像飞入顶栏或切换页面后不再重播。
let hasWoken = false;

export function useNexusAvatarState(roomId: string | null | undefined): {
  onClipEnded: () => void;
  state: NexusAvatarState;
} {
  const reducedMotion = usePrefersReducedMotion();
  const roomActivity = useRoomActivity();
  const { status: threadsStatus, threads } = useResidentThreads(MAIN_SCOPE);
  const [cue, setCue] = useState<NexusAvatarCue | null>(() => (hasWoken || reducedMotion ? null : "waking"));

  useEffect(() => {
    if (cue === "waking") hasWoken = true;
  }, [cue]);

  const previousThreadsRef = useRef<ReadonlyMap<string, string> | null>(null);
  useEffect(() => {
    if (threadsStatus !== "ready") return;
    const previous = previousThreadsRef.current;
    previousThreadsRef.current = new Map(threads.map((thread) => [thread.thread_id, thread.status]));
    if (!reducedMotion && findNewlyCompletedThread(previous, threads)) {
      setCue("milestone_level_up");
    }
  }, [reducedMotion, threads, threadsStatus]);

  const onClipEnded = useCallback(() => setCue(null), []);
  const base = resolveNexusAvatarBaseState({
    background: getThreadsActivity(threads),
    foreground: roomId ? roomActivity.get(roomId) : null,
  });
  return { onClipEnded, state: cue ?? base };
}
