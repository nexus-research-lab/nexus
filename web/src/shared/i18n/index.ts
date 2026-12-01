/**
 * 国际化入口
 *
 * - `messages.ts` 只暴露 Locale、翻译键与按语言单飞加载、加载后同步读取的目录，不保存具体文案，也不静态导入目录；启动入口预载当前语言，另一语言只在切换时加载。
 * - `messages.test-support.ts` 静态汇总中英文目录，只供测试断言使用，生产代码不得导入。
 * - `i18n-provider.tsx` 只负责语言选择、持久化和参数格式化；Context 值按语言与目录记忆化，切换语言先加载目标目录再提交，未预载的宿主（Gallery、夹具）在首个目录到达前挂起。
 * - 具体文案按职责归入 `catalog/`，禁止恢复单文件巨型语言对象。
 *
 * - `locale-settings.ts` 是无 Provider/目录依赖的语言偏好入口，并以 `getIntlLocale` 唯一映射 Intl 格式化区域（zh→zh-CN，en→en-US）；存储读写失败不阻断渲染或当前页面语言切换，启动失败面也复用它。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
