/**
 * INPUT: 主窗口 DM 的 Room ID、头像尺寸与可访问名称。
 * OUTPUT: 套在公共头像壳里的 Nexus 状态视频：循环片段一直播放，一次性片段播完回到基础状态；
 *         视频就绪前显示同一片段的首帧，减少动效时只显示首帧，播放失败时退回首帧静态图。
 * POS: Nexus 动态头像的播放器；状态由 `use-nexus-avatar-state.ts` 决定，素材由 `nexus-avatar-clips.ts` 映射。
 */
"use client";

import { type ComponentProps, useState } from "react";

import { usePrefersReducedMotion } from "@/shared/lib/react/use-prefers-reduced-motion";
import { UiAgentAvatar } from "@/shared/ui/display/avatar";

import { NEXUS_AVATAR_CLIPS, type NexusAvatarClip } from "./nexus-avatar-clips";
import { useNexusAvatarState } from "./use-nexus-avatar-state";

type NexusMotionAvatarProps = Omit<ComponentProps<typeof UiAgentAvatar>, "avatar" | "media"> & {
  roomId?: string | null;
};

export function NexusMotionAvatar({ roomId, ...props }: NexusMotionAvatarProps) {
  const { onClipEnded, state } = useNexusAvatarState(roomId);
  return (
    <UiAgentAvatar
      {...props}
      data-nexus-avatar-state={state}
      media={<NexusAvatarMedia clip={NEXUS_AVATAR_CLIPS[state]} onEnded={onClipEnded} />}
    />
  );
}

const MEDIA_CLASS_NAME = "h-full w-full bg-white object-cover";

function NexusAvatarMedia({ clip, onEnded }: { clip: NexusAvatarClip; onEnded: () => void }) {
  const reducedMotion = usePrefersReducedMotion();
  const [failedVideo, setFailedVideo] = useState<string | null>(null);
  if (reducedMotion || failedVideo === clip.video) {
    return <img alt="" className={MEDIA_CLASS_NAME} src={clip.poster} />;
  }
  return (
    <ClipVideo
      clip={clip}
      key={clip.video}
      onEnded={onEnded}
      onFailed={() => {
        setFailedVideo(clip.video);
        if (clip.playback === "one_shot") onEnded();
      }}
    />
  );
}

function ClipVideo({
  clip,
  onEnded,
  onFailed,
}: {
  clip: NexusAvatarClip;
  onEnded: () => void;
  onFailed: () => void;
}) {
  // 静音 + playsInline 满足 WebView 与浏览器的自动播放策略；被拒绝时停在首帧。
  return (
    <video
      aria-hidden="true"
      autoPlay
      className={MEDIA_CLASS_NAME}
      disablePictureInPicture
      loop={clip.playback === "loop"}
      muted
      onEnded={clip.playback === "one_shot" ? onEnded : undefined}
      onError={onFailed}
      playsInline
      poster={clip.poster}
      preload="auto"
      src={clip.video}
    />
  );
}
