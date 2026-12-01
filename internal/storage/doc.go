// Package storage 负责数据库连接打开与 migration 目录/方言解析。
//
// L2 | 父级: internal（L1 见 AGENTS.md）
//
// 成员清单：
//   - database.go：OpenDB 打开带 immediate transaction、busy timeout、WAL/NORMAL 默认策略、外键保护与 64 MiB 默认页缓存的运行连接；OpenMigrationDB 提供 migration 专用连接。
//   - database_benchmark_test.go：临时 SQLite 写事务、冷启动迁移与点查延迟基准；仅测试使用。
//   - dialect.go：MigrationDirName / GooseDialect 解析驱动的迁移目录与 goose 方言；SQLDialect 提供绑定位、JSON 值与单参数 JSON 数组集合片段。
//   - time_value.go：统一解析 SQLite/PostgreSQL 聚合 deadline 返回的可空时间值。
//   - room_lock.go：跨 repository 的 Room-first mutation 行锁协议。
//   - integration_test.go / workgraph*_integration_test.go：临时 SQLite/PostgreSQL 的迁移、事务回滚、并发幂等与 Draft/历史读取验收；仅测试使用。
//   - workgraph_read_benchmark_test.go：合成长历史读取基准与完整/窗口投影一致性回归；只使用临时数据库。
//   - inbox/：主窗口 inbox 事件；幂等追加、按 seq 有序，状态只经条件更新迁移。
//   - queueadmission/：保存不受 Agent workspace 控制、与精确队列 payload 和物理会话绑定的一次性直接用户配置 admission。
//   - configuration/：仅供宿主读取的配置 revision 持久密钥，原子初始化且缺失/损坏不重新生成。
//   - channelauthorization/：保存 owner-main 私有 DM 发起的 Channel 授权 flow、
//     加密短期展示材料与不含秘密的不可变 completion audit。
//   - connectors/：OAuth client 与人类批准的 durable Connector authorization flow，
//     包括加密临时凭据、轮询领取和事务终态。
//   - skills/：保存 owner Skill catalog、持久单调版本及跨进程 mutation transaction。
//   - teamrelay/：按 deployment 幂等保存一份 Relay Message 与 room_seq，并为各 owner 保存独立恢复游标。
//
// 暴露接口：OpenDB、OpenMigrationDB、MigrationDirName、GooseDialect、
// NullableTime、LockRoomForMutation，以及各领域 Repository 构造器。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package storage
