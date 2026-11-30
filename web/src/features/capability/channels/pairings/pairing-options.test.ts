// INPUT: 配对中文兼容搜索标签与完整中文 capability 分片。
// OUTPUT: 证明小型镜像与目录逐项一致，目录改名时测试失败而不是静默漂移。
// POS: 配对标签镜像的一致性回归；运行时代码不引入整份分片。
import { expect, it } from "vitest";
import { zhCapabilityMessages } from "@/shared/i18n/catalog/zh/capability";
import { CHANNEL_LABELS, CHAT_TYPE_LABELS, getPairingLabels } from "./pairing-options";

it("mirrors the Chinese capability catalog for legacy search labels", () => {
  const fromCatalog = getPairingLabels((key) => zhCapabilityMessages[key]);
  expect(CHANNEL_LABELS).toEqual(fromCatalog.channels);
  expect(CHAT_TYPE_LABELS).toEqual(fromCatalog.chatTypes);
});
