/**
 * app/
 *
 * ## 职责
 *
 * - `app-providers.tsx` 只装配应用级 Provider；把解析后的视觉主题经 `setDesktopTheme` 同步给桌面壳。
 * - `auth/` 持有认证资源与用户作用域切换事务。
 * - `runtime-options-resource.ts` 拉取运行时配置并原子提交给 Config 快照。
 * - `router/` 与 `layout/` 分别拥有路由树和常驻应用壳层。认证守卫使用公共资源状态与双语文案，读取失败只展示恢复操作，不显示底层诊断；认证状态仍由 Auth Provider 唯一持有。
 * - 路由模板与资源身份编码统一消费 `shared/navigation/route-paths.ts`；App 不拥有供底层 Feature 反向依赖的路径常量。
 * - 路由 Suspense 与首次认证加载占位显式携带 `data-bootstrap-pending`，由 Bootstrap 观察首屏提交后统一通知桌面就绪。
 * - `styles/theme-tokens.css` 持有主题、语义别名与跨组件几何尺度，`theme-recipes.css` 消费这些定义；静态缺失引用、主题循环与局部重复声明由 `frontend-token-contract.test.mjs` 拦截，浏览器负责实际解析和布局。完整规则只在 `docs/specs/frontend-engineering-spec.md` 与 `design.md` 维护。
 *
 * 应用级副作用不得下沉到 `shared/`；Bootstrap 只调用这里的完整启动命令，不解释资源协议。
 *
 * AuthGuard 对服务器认证状态中的 `web_access_disabled` 显示 App 使用提示，不挂载受保护工作台；Desktop 的本地 Authority 不受此门禁影响。实际权限由后端校验，前端判断不能替代 API/WebSocket 门禁。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
