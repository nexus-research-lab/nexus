# Nexus Core Web

React + Vite 前端。

## 技术栈

- React 19
- Vite 7
- React Router 7
- TypeScript 5
- Zustand
- Tailwind CSS 4

## 目录

```text
src/
├── app/            # 样式、路由常量
├── features/       # 业务模块
├── hooks/          # 页面与会话 hooks
├── lib/            # API、WebSocket、工具函数
├── pages/          # 路由页面
├── routes/         # Router 定义
├── shared/         # 共享 UI
├── store/          # Zustand 状态
└── types/          # 类型定义
```

## 环境变量

```bash
cp env.example .env.local
```

本地开发常用配置：

```bash
VITE_WS_URL=/nexus/v1/chat/ws
VITE_API_URL=/nexus/v1
```

如果不写 `VITE_API_URL` / `VITE_WS_URL`，前端会默认跟随当前域名访问 `/nexus/v1/...`，开发环境由 Vite 代理转发到后端。

如果后端启用了 `AUTH_LOGIN_PASSWORD`，前端会自动走浏览器登录页并通过 `HttpOnly` Cookie 维持会话，无需在前端配置任何访问令牌。

## 启动

```bash
pnpm install
pnpm run dev
```

默认地址：`http://localhost:3000`

## 校验

```bash
pnpm run build
pnpm run start
pnpm run lint
pnpm run typecheck
```

## 路由

```text
/                                   重定向到 /app 工作台
/dms                                私聊目录
/rooms                              房间目录
/rooms/:room_id                     房间入口
/rooms/:room_id/conversations/:conversation_id
/contacts                           联系人目录
/contacts/:agent_id                 联系人详情
```

## 后端通信

- HTTP：`VITE_API_URL`
- WebSocket：`VITE_WS_URL`
- 认证：浏览器登录成功后自动携带 Cookie
