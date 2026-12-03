# Project 规范

Project 是一个人在一个工作目录里的一段长期工作。协调者（主智能体在项目语境中运行）和以后的 thread 都在这个目录里干活。

本文只记录已落地的行为。分期方案见 #377；尚未实现的阶段（协调者对话、thread、按项目整理记忆）在落地时再写入本文。

## 1. 已实现范围（P1a）

数据、接口与目录已经就绪，尚未接运行时：暂停、归档只改状态，协调者对话与定时任务由 P1c 接上。

## 2. 数据

- `projects`（迁移 00175）：`project_id`、`owner_user_id`、`work_dir`、`name`、`goal`、`instructions`、`status`、`work_dir_state`、`settings`（JSON）、`revision`、时间戳。
  - `work_dir` 是规范化后的绝对路径（已解析符号链接），同一 owner 下唯一。
  - `name` 为空时取目录名；`instructions` 上限 16,000 字符。
  - `status`：`active` · `paused` · `archived`；`work_dir_state`：`ok` · `missing`。
  - `settings`：协调者模型，以及 thread 的默认执行 Agent、模型、effort、并发上限。P1 只存不用。
- `project_context_items`：用户上传的附加文件，只存名称、大小和文件副本引用。
- wire 视图与词汇的唯一来源是 `internal/protocol/project.go`。

## 3. 目录

```text
users/<owner>/
  workspace/.projects/<name>/        # 服务端部署的工作目录可选根
  state/projects/<project_id>/
    memory/                          # 协调者的项目记忆（P1b 起作为 NEXUS_MEMORY_DIR）
    context/                         # 附加上下文文件副本
```

- 项目状态目录随项目创建、随项目删除；宿主全部经 `confinedfs` 从 owner 数据根逐级进入。
- `runtime/projects/` 是 transcript store，与 Project 无关。
- 删除项目只删除记录、状态目录和附加文件，**不删除用户的工作目录**。

## 4. 工作目录规则

- **桌面与本地单用户**（未要求认证）：任意本机已有目录。拒绝相对路径、不存在的路径、文件、系统根目录，以及 Nexus 宿主目录 `app/` 本身、其内部或其祖先。
- **认证部署**：只能选 owner `workspace/.projects/` 下的已有目录（不含该根），越出即拒绝；可通过接口在该根下新建一个目录。放在 workspace 内，Linux 隔离下 runtime cwd 才属于当前 owner。本期不接 shared workspace ACL。
- **唯一性**：创建和改目录都校验同一 owner 下不重复；数据库唯一约束是并发下的兜底。
- **目录失效**：读取项目时探测，目录不存在即记为 `missing`；重新指定目录并通过校验后恢复为 `ok`。探测结果不推进 `revision`。`missing` 时不启动新 run（由 P1c 执行）。

## 5. HTTP

所有读写按当前 owner 鉴权；失败以 FailureCore 返回 `project.*` code。

| 方法与路径 | 说明 |
| --- | --- |
| `GET /projects?include_archived=true` | 列表，默认隐藏已归档 |
| `POST /projects` | 新建：`work_dir` 必填，`name`、`goal`、`instructions`、`settings` 可选 |
| `GET /projects/{project_id}` | 读取，顺带探测目录状态 |
| `PATCH /projects/{project_id}` | 带 `revision` 的条件更新；`status` 承担暂停 / 恢复、归档 / 取消归档 |
| `DELETE /projects/{project_id}` | 删除；不删工作目录 |
| `GET/POST /projects/{project_id}/context-items` | 列出 / 上传（multipart `file`，可选 `label`，单个 20 MiB） |
| `DELETE /projects/{project_id}/context-items/{item_id}` | 删除附加文件 |
| `GET/POST /projects/work-dir-candidates` | 列出 / 新建 `workspace/.projects/` 下的目录 |

错误 code：`project.not_found`(404)、`project.revision_conflict` / `project.work_dir_taken` / `project.work_dir_exists`(409)、`project.work_dir_required` / `project.work_dir_not_found` / `project.work_dir_out_of_scope` / `project.invalid_input`(400)、`project.context_item_too_large`(413)。

## 6. 命名

「项目」只指本功能。Linux 多用户隔离的跨用户共享目录统一称 shared workspace（见 `workspace-isolation-spec` §10.2）。
