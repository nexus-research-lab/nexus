/**
 * INPUT: 头像标识、名称与稳定 Room identity。
 * OUTPUT: 图片路径、内置组合头像 SVG（素材就绪后）、完整 Unicode 姓名缩写与默认图标编号。
 * POS: 跨目录、聊天和 Launcher 的身份投影；尺寸、图片失败回退与 Humation 就绪订阅由公共 Avatar 持有。
 */
import {
  isHumationAvatarId,
  resolveHumationAvatarSrc,
} from "@/shared/lib/humation/humation-avatar-loader";
import { splitTextGraphemes } from "./text-graphemes";

const AVATAR_PASSTHROUGH_PREFIXES = [
  "http://",
  "https://",
  "data:",
  "blob:",
  "/",
];

export type AvatarIconFamily = "agent" | "room";

export const AGENT_ICON_ID_START = 1;
export const AGENT_ICON_ID_END = 53;
export const ROOM_ICON_ID_START = 1;
export const ROOM_ICON_ID_END = 36;

export function getInitials(
  name: string | null | undefined,
  fallback = "AG",
  maxLength = 2,
): string {
  if (!name) {
    return fallback;
  }

  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return fallback;
  }
  if (parts.length === 1) {
    return splitTextGraphemes(parts[0].toUpperCase()).slice(0, maxLength).join("");
  }
  return parts
    .slice(0, maxLength)
    .map((part) => splitTextGraphemes(part.toUpperCase())[0] ?? "")
    .join("");
}

/**
 * 将头像标识解析为可直接使用的图片地址。Humation 标识在素材按需加载完成前返回 null，
 * 渲染方需通过 `useHumationAvatarsReady` 订阅就绪后重渲染。
 */
export function getIconAvatarSrc(
  avatar: string | null | undefined,
  iconFamily: AvatarIconFamily = "agent",
): string | null {
  const normalizedAvatar = avatar?.trim();
  if (!normalizedAvatar) {
    return null;
  }
  if (isHumationAvatarId(normalizedAvatar)) {
    return resolveHumationAvatarSrc(normalizedAvatar) ?? null;
  }
  if (
    AVATAR_PASSTHROUGH_PREFIXES.some(
      (prefix) => normalizedAvatar.startsWith(prefix),
    )
  ) {
    return normalizedAvatar;
  }
  return `/icon/${iconFamily}/${normalizedAvatar}.png`;
}

function getStableIconId(
  seed: string | null | undefined,
  startInclusive: number,
  endInclusive: number,
): string {
  const normalizedSeed = seed?.trim() || "nexus";
  const range = endInclusive - startInclusive + 1;
  let hash = 0;

  for (let index = 0; index < normalizedSeed.length; index += 1) {
    hash = (hash * 31 + normalizedSeed.charCodeAt(index)) >>> 0;
  }
  return String(startInclusive + (hash % range));
}

/** 未配置头像的 Room 使用稳定编号，避免重渲染时改变视觉身份。 */
export function getRoomAvatarIconId(
  roomId: string | null | undefined,
  roomName: string | null | undefined,
  explicitAvatar?: string | null,
): string {
  return explicitAvatar?.trim() || getStableIconId(
    roomId || roomName,
    ROOM_ICON_ID_START,
    ROOM_ICON_ID_END,
  );
}
