/**
 * 内置 Humation
 *
 * - 上游 https://github.com/humation-labs/humation，固定提交 f47bb3dee04f21e377b6114141737280b8daa68b，素材版本 1.0.1。代码与素材保留 MIT LICENSE，不使用 npm 包。
 * - create-avatar.ts、types.ts、assets.ts 为上游源码快照；仅增加文件契约头，assets.ts 另调整类型导入，保留原始 SVG 与英文上游注释以便核对。
 * - `humation-avatar-loader.ts` 是素材进入首屏之外的唯一边界：单飞动态加载 `avatar.ts`/`assets.ts`、就绪订阅，以及就绪后同步解析 h1: 与界面内 `humation-seed:` 种子标识（只在子智能体与工作图投影中传递，不写服务端）。生产代码不得静态导入 `avatar.ts`；`use-humation-avatars.ts` 是头像视图订阅就绪与触发加载的唯一 React 适配，未就绪时头像保持空白壳而不先显示姓名缩写。
 * - avatar.ts 持有 Nexus 的 h1: 版本化头像标识、边界校验和图片投影。字段顺序与部件 ID 不得重排/复用；新增素材只追加，保存显式部件避免扩容改变已有头像。
 * - 随机头像种子复用 `shared/lib/uuid.ts` 的浏览器兼容入口，支持 HTTP 内网环境；不直接依赖安全上下文专用的 `crypto.randomUUID()`。
 * - nexus-parts.ts 为 Nexus 自有配件，坐标沿用 Humation item 层；不改动上游素材文件。
 * - 构建分发的许可副本位于 `web/public/licenses/humation.txt`，更新上游许可时同步两处。
 * - `create-avatar.ts` 额外导出上游 `fnv1a`，Nexus 复用同一散列为背景选择固定八色之一；背景写入 h1 标识，读取已保存头像不重新随机。
 *
 * L2 | 父级: shared/lib/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 shared/lib/index.ts（L2）
 */
export {};
