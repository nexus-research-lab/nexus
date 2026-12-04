# AGENTS.md

`nexus` — 多智能体桌面/网页应用（Go 后端 + React 前端）。产品契约统一维护在 `docs/specs/`（索引见 `docs/README.md`），禁止向本文件追加具体产品行为细节。

## 不可替代的规则与工程判断

- **日常验证预算**：日常仅运行定向包测试或 `make check-go` / `make check-web` 加定向 `pnpm --dir web test <path>`。**默认不要运行** `go test ./...`、`make check-go-full` 或 `make check-web-full`——仅在发版、改动共享协议/基础设施或用户明确要求时执行（完整目标见 `makefile`）。
- **已机械化门禁**（不要在文档里重复转述）：
  - 后端：`scripts/check-architecture`（包依赖分层、`textutil` 私有复制禁止、闭源 SDK 隔离、`*sql.Tx` 提交归属、生产包禁止 `import "testing"`、`SQLDialect` 集中化）与 `make check-normalization`（`tools/trimcheck` 单入口 `strings.TrimSpace`）。
  - 前端：`web/eslint.config.mjs` + `web/scripts/*.test.mjs`（`nexus/*` 规则、`no-alert`、禁止测试脆弱 DOM 选择器、Token/焦点/循环依赖/Windows 主题一致性合同）。
- **规范状态目录与迁移**：启动只读写规范 `.nexus` 布局；历史布局统一通过可重试、支持跨版本直跳的 `internal/migration` 迁移，不保留旧路径兼容回退读。
- **宿主文件边界**：宿主对工作区、transcript、artifact、用户 Skill 或 Room 状态的文件操作必须经过 `internal/infra/confinedfs`。
- **后端设计判断**：
  - `app` 只做装配、路由与生命周期，不写业务规则。
  - 长流程拆成传递语义结构体的私有阶段函数；同一产品语义只保留一个投影入口；优先收口分散的领域逻辑，不堆砌透传薄包装。
  - DM 是 Room 的一种：共享执行阶段只在 `internal/service/runtimehost` 实现一次，Room 仅注入多成员槽位与公开/私密策略。
- **失败与副作用纪律**：变更事实只能由事务、revision、持久 ACK 或领域回执证明；断连或超时后进入 `unknown` 并先对账，严禁自动重放副作用（详见 `docs/specs/failure-recovery-spec.md`）。
- **测试与仓库卫生**：新增测试覆盖未测的可观察行为分支，禁止用源码正则或装饰性样式断言代替行为测试。提交信息使用 emoji 前缀 + 英文摘要（如 `:sparkles: ...`），用户可见变更同步更新 `CHANGELOG.md`。
