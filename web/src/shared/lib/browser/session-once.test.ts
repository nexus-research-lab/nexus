// INPUT: 可用与被拒绝的 sessionStorage。
// OUTPUT: 同一键只领取一次；存储不可用时永不领取。
// POS: 一次性恢复哨兵的行为回归。
import { afterEach, expect, it, vi } from "vitest";
import { claimSessionOnce } from "./session-once";

afterEach(() => {
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

it("claims each key once per tab session", () => {
  expect(claimSessionOnce("reload:a")).toBe(true);
  expect(claimSessionOnce("reload:a")).toBe(false);
  expect(claimSessionOnce("reload:b")).toBe(true);
});

it("refuses the claim when session storage is unavailable", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
  expect(claimSessionOnce("reload:a")).toBe(false);
});
