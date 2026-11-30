// INPUT: 头像标识（持久 h1: 或界面内的稳定种子标识）与按需加载的 Humation 素材模块。
// OUTPUT: 单飞加载、就绪订阅，以及就绪后同步解析的本地 SVG 图片地址。
// POS: Humation 素材进入首屏之外的唯一边界；消费者不得静态导入 avatar.ts/assets.ts。

type HumationAvatarModule = typeof import("./avatar");

const HUMATION_PERSISTED_PREFIX = "h1:";
// 种子标识只在界面内传递（子智能体、工作图节点），不写入服务端。
const HUMATION_SEED_PREFIX = "humation-seed:";

let loadedModule: HumationAvatarModule | null = null;
let pendingLoad: Promise<HumationAvatarModule> | null = null;
const listeners = new Set<() => void>();

export function createSeededHumationAvatarId(seed: string): string {
  return `${HUMATION_SEED_PREFIX}${seed.trim() || "nexus"}`;
}

export function isHumationAvatarId(value: string | null | undefined): boolean {
  const normalized = value?.trim() ?? "";
  return normalized.startsWith(HUMATION_PERSISTED_PREFIX)
    || normalized.startsWith(HUMATION_SEED_PREFIX);
}

export function getLoadedHumationAvatars(): HumationAvatarModule | null {
  return loadedModule;
}

export function loadHumationAvatars(): Promise<HumationAvatarModule> {
  if (loadedModule) {
    return Promise.resolve(loadedModule);
  }
  pendingLoad ??= import("./avatar").then(
    (module) => {
      loadedModule = module;
      listeners.forEach((listener) => listener());
      return module;
    },
    (error: unknown) => {
      // 分块失败后允许下一次挂载重新请求，不把一次网络错误固化为永久缺图。
      pendingLoad = null;
      throw error;
    },
  );
  return pendingLoad;
}

export function subscribeHumationAvatars(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 素材未就绪返回 undefined（调用方保持中性占位），非法标识返回 null，就绪后返回图片地址。
 */
export function resolveHumationAvatarSrc(value: string): string | null | undefined {
  const normalized = value.trim();
  if (!isHumationAvatarId(normalized)) {
    return null;
  }
  if (!loadedModule) {
    return undefined;
  }
  return normalized.startsWith(HUMATION_SEED_PREFIX)
    ? loadedModule.getSeededHumationAvatarSrc(normalized.slice(HUMATION_SEED_PREFIX.length))
    : loadedModule.getHumationAvatarSrc(normalized);
}
