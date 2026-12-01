/**
 * Organization 邀请入口
 *
 * - 未登录可注册加入，也可带站内 redirect 去登录；已登录且无组织只确认加入，不再填写账号密码。已经有组织明确阻止加入，不自动退出原组织。
 *
 * - `join-organization-page.tsx` 是无需预登录的一次性邀请接受页；只从路由读取 token，通过 Control 预览邀请，并让受邀者自设账号。
 * - 成功后刷新统一认证状态并进入 `/app` 工作台；邀请无效、过期、撤销、重复使用或用户名冲突时不得自动重放提交。
 * - 页面不保存邀请 token，不实现邮件发送，也不创建第二套注册或 Organization 数据源。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
