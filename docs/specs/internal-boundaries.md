# Internal 模块边界

静态导入分层、`textutil` 私有复制、`*sql.Tx` 提交归属、`SQLDialect` 集中化、生产代码禁止 `import "testing"`、闭源 SDK 隔离以及单入口 `strings.TrimSpace` 已由 `scripts/check-architecture` 与 `make check-normalization`（`tools/trimcheck`）机械门禁；包职责地图维护在各 Go 包的 `doc.go`。

## 不可机械替代的所有权决策

- **MCP 服务身份边界**：
  - 所有宿主自研模型工具统一注册在单一 `nexus` MCP 服务下（`internal/mcp/`）；禁止通过临时 JSON 文件控制模型行为。
  - 第三方 MCP 服务保留独立身份，不提供通用代理 REST 端点。
  - 不暴露 `manager` 或 `configuration` MCP 服务；`internal/mcp/command/computer` 仅消费 `service/computeruse` 的窄 `Service` 接口。
- **DM 与 Room 共用宿主**：`service/dm.Service` 与 `service/room/realtime.Service` 共同内嵌 `service/runtimehost.Host`，共享轮次与运行时阶段只实现一次（禁止反向依赖已由 `scripts/check-architecture` 门禁）。
- **会话删除与历史投影**：
  - 跨表会话清理在调用方单一 `*sql.Tx` 内完成，SQL 留在领域仓储（仓储禁止自行 `Commit`/`Rollback` 已由 `checkTxOwnershipFile` 门禁）。
  - 历史投影只保留唯一规范链路，禁止重建平行投影栈。
