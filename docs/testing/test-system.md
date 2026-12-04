# 测试体系与运行入口

增量 Go 包选择（`scripts/check-go-scope`）、`make` 目标（`makefile`）与 CI 分片（`.github/workflows/{backend,frontend}-check.yml`）以代码本身为准。本文件仅保留非显而易见的测试原则与本地运维配方。

## 测试原则

- 只断言可观察行为（状态转移、协议/线格式契约、网络/WS 请求、布局/滚动/焦点/ARIA）。
- 静态架构与 Token 约束归 `scripts/check-architecture`、ESLint 与 `web/scripts/*.test.mjs`，禁止在单元测试里读源码文本或断言装饰性 Tailwind 类名。
- 日常保持定向验证（`make check-go`、`make check-web`、`pnpm --dir web test <path>`）；`make check-go-full` 与 `make check-web-full` 仅用于 CI、发版或改动共享基础设施/协议。

## 本地双驱动 Postgres 集成测试

严禁将 `NEXUS_TEST_POSTGRES_URL` 指向已安装的正式/桌面数据库，使用临时隔离实例：

```bash
PGDATA=$(mktemp -d)
initdb -D "$PGDATA" -U postgres -A trust
pg_ctl -D "$PGDATA" -o "-p 55432 -k $PGDATA" -l "$PGDATA/pg.log" start
createdb -h 127.0.0.1 -p 55432 -U postgres nexus_test
NEXUS_TEST_POSTGRES_URL="postgres://postgres@127.0.0.1:55432/nexus_test?sslmode=disable" go test ./internal/storage/... ./cmd/nexus-server -run TestPreviousReleaseDatabaseUpgrade
```

## 真实浏览器冒烟测试

```bash
pnpm --dir web exec playwright install chromium
pnpm --dir web run build
NEXUS_RUN_BROWSER_SMOKE=1 go test -v ./internal/app/server -run TestBrowserSmoke
```

`TestBrowserSmoke` 验证真实 HTTP/WS + 生产静态包 + Chromium 链路，不能替代 macOS/Windows 桌面壳原生验收。

## WorkGraph 压测与诊断口径

- 长历史读取投影验证：`go test -timeout 45s ./internal/storage -run TestWorkGraphReadProjectionIntegration` 或 `-bench BenchmarkWorkGraphRuntimeRead`。
- 命令调用诊断聚合入口在 `scripts/workgraph-command-report`（`LOG_FORMAT=json`）；汇报任何基准数字时须同时给出场景参数、样本量与限制前提。
