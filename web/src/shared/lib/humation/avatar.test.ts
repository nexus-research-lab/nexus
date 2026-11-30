import { expect, it } from "vitest";
import { avatarAssets, createAvatarState, decodeAvatar, encodeAvatar, getHumationAvatarSrc, getSeededHumationAvatarSrc } from "./avatar";
import { getIconAvatarSrc } from "@/shared/lib/avatar";
import {
  createSeededHumationAvatarId,
  getLoadedHumationAvatars,
  isHumationAvatarId,
  loadHumationAvatars,
  resolveHumationAvatarSrc,
} from "./humation-avatar-loader";

// 必须先于加载素材的用例执行：证明头像投影在素材就绪前只给出中性空值。
it("keeps Humation identifiers pending until the asset chunk loads on demand", async () => {
  const persisted = encodeAvatar(createAvatarState("pending"));
  const seeded = createSeededHumationAvatarId("  task-1  ");
  expect(getLoadedHumationAvatars()).toBeNull();
  expect(isHumationAvatarId(persisted) && isHumationAvatarId(seeded)).toBe(true);
  expect(resolveHumationAvatarSrc(seeded)).toBeUndefined();
  expect(getIconAvatarSrc(persisted)).toBeNull();

  const [first, second] = await Promise.all([loadHumationAvatars(), loadHumationAvatars()]);
  expect(first).toBe(second);
  expect(getIconAvatarSrc(persisted)).toBe(getHumationAvatarSrc(persisted));
  expect(getIconAvatarSrc(seeded)).toBe(getSeededHumationAvatarSrc("task-1"));
  expect(resolveHumationAvatarSrc("5")).toBeNull();
});

it("round-trips stable selections, colors and Nexus parts through the existing avatar field", () => {
  const state = createAvatarState("agent-123");
  expect(state).toEqual(createAvatarState("agent-123"));
  for (const part of avatarAssets.parts) {
    const customized = { ...state, selections: { ...state.selections, [part.selectionSlot]: part.id } };
    const value = encodeAvatar(customized);
    expect(value.length).toBeLessThanOrEqual(255);
    expect(decodeAvatar(value)).toEqual(customized);
    const src = getIconAvatarSrc(value);
    expect(src).toBe(getHumationAvatarSrc(value));
    expect(decodeURIComponent(src!)).toContain(`data-hm-part-id="${part.id}"`);
  }
});
it("rejects malformed colors, wrong slots, unknown versions and oversized input", () => {
  const valid = encodeAvatar(createAvatarState("test"));
  for (const value of ["h1:", valid.replace("h1:", "h2:"), valid + ".extra", valid.replace(/\.[A-F0-9]{6}$/, '.<svg>'), 'h1:' + 'a'.repeat(256), valid.replace(/hm1-p-\d+/, "unknown")]) {
    expect(decodeAvatar(value)).toBeNull();
  }
  expect(getIconAvatarSrc("h1:bad")).toBeNull();
  expect(getIconAvatarSrc("5")).toBe("/icon/agent/5.png");
});
