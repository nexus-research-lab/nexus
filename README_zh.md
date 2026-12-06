<div align="center">

# Nexus

[![Go 1.26+](https://img.shields.io/badge/go-1.26+-00ADD8.svg)](https://go.dev/)
[![Node.js 22+](https://img.shields.io/badge/node-22+-339933.svg)](https://nodejs.org/)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-yellow.svg)](https://www.apache.org/licenses/LICENSE-2.0)

<p align="center">
  <strong>中文</strong> | <a href="./README.md">English</a>
</p>

</div>

---

<div align="center">
<img src="docs/images/nexus.gif" alt="Nexus 工作台" width="100%">
</div>

---

## 项目概述

Nexus 是面向个人、科研团队与开发者的开源 Agent 协作工作台。从日常个人助理到长期项目开发、再到多角色团队协作，全部统一在同一个工作空间里完成：

* **主窗口前厅与后台任务**：唯一常驻的个人主窗口快问快答直接回，写代码、查资料、出文档自动分流到后台任务（支持自动续用已有/已完成线程与并行排队），交付物汇总在右侧「产出」面板随时预览
* **项目（Projects）**：绑定本机或工作区目录，提供独立项目指令、附加上下文、项目记忆、定时任务与项目线程，围绕一个目录长期推进
* **多智能体 Room 协作**：支持多个可独立命名、拥有专属工作区与文件式持久记忆的 Agent 在同一房间里分工、交接、复核，配合 Goal 与工作图推进复杂任务
* **持续记忆与主动执行**：内置 `nxs` 运行时维护 `MEMORY.md` 与 `memory/` 主题文件（主智能体支持 `SOUL.md` 自调性格），结合定时任务、主动跟进（`follow_up`）与 Echo 静默推进工作
* **桌面与外部扩展**：内置工作台浏览器 + 多配置 Chrome 扩展（代码模式）、桌面端电脑操控（CUA）、内置办公文档 Skill（Word / PDF / PowerPoint / Excel）以及飞书、钉钉、腾讯文档、语雀与自定义 MCP 连接器

Nexus 将个人助理、项目工作区、多智能体协作和外部工具能力整合在同一套开放架构上。

---

## 技术架构

<div align="center">
<img src="./docs/images/nexus-architecture-diagram.svg" alt="Nexus 总体技术架构" width="100%">
</div>

<p align="center">
  <a href="./docs/nexus-architecture-blueprint.md">技术架构</a> ·
  <a href="./docs/README.md">文档索引</a>
</p>

---

## 核心特性


| **分类** | **特性** | **优势** |
| --- | --- | --- |
| **主窗口与后台任务** | 唯一常驻前厅、自动开/续后台线程、右侧「任务」与「产出」面板 | 主聊保持空闲秒回，重活并行跑在后台，成品集中预览 |
| **项目（Projects）** | 绑定工作目录、项目指令、附加上下文、独立项目记忆与项目线程 | 围绕单个仓库或资料目录长期推进，不与个人记忆串台 |
| **Agent 与 Room 协作** | 独立身份/工作区/文件记忆，Room @ 提及、分工复核与工作图 | 多角色协作清晰可控，换人接手不断上下文 |
| **主动执行与自动化** | 定时任务、一次性跟进（`follow_up`）与 Echo 静默检查 | 按周期或条件自动推进，只在需要你时提醒 |
| **桌面、技能与连接器** | 工作台浏览器、多配置 Chrome 扩展、电脑操控（CUA）、Skill 与 MCP | 打通本地文件、网页、桌面应用与企业外部系统 |
| **部署灵活性** | Web 界面、Docker/源码服务端、macOS/Windows 原生桌面 | 满足个人本机与团队服务端多场景部署 |


---

## 快速开始

### 选择 Agent runtime 后端

Nexus 支持 `nxs` 与 `claude` 两种 Agent runtime。官方 Nexus 发布包默认携带
闭源的 `nxs` runtime 可执行程序，其 Go 实现不属于本开源仓库；Product 只把它
当作公开 Agent SDK Bridge 契约后的可替换子进程。

`nxs` 支持 Anthropic Messages、OpenAI Chat Completions 与 OpenAI Responses。
Responses Provider 仅适用于 `nxs`，公开集成边界见
[OpenAI Responses runtime 集成](./docs/specs/openai-responses-runtime-spec.md)。

`claude` 后端通过 Claude Code 运行 Agent。使用时需单独安装 Claude Code，选择
`claude` runtime，并确保后端机器能够执行该命令。

```bash
# macOS / Linux / WSL
curl -fsSL https://claude.ai/install.sh | bash

# 也可以使用 npm 安装
npm install -g @anthropic-ai/claude-code
```

Windows PowerShell：

```powershell
irm https://claude.ai/install.ps1 | iex
```

也可以使用 WinGet：

```powershell
winget install Anthropic.ClaudeCode
```

### 桌面 App

* macOS：`Nexus-macos-<version>-<build>.dmg`
* Windows：`NexusSetup-<version>-<build>.exe`

安装前校验对应的 `.sha256`。桌面 App 本地数据统一存放在 `~/.nexus`。

macOS 源码调试直接运行 `make app-run`；桌面本地主体不依赖 Control。

macOS Apple Silicon / Intel 和 Windows x64 桌面端可在设置中启用「电脑操控（CUA）」。Nexus 安装固定的 v0.2.0 Runtime，并校验发布包摘要。[接入指南](docs/guides/computer-use.md)。

### 服务端部署

#### Docker 部署

服务端部署推荐使用 Docker Compose：

```bash
cat > .env <<'EOF'
AUTH_INIT_OWNER_PASSWORD=your-password
CONTROL_SERVICE_TOKEN=replace-with-openssl-rand-hex-32
HTTP_PORT=80
HOST_DATA_DIR=./data
# 可选：源码部署需手动设置，Docker 留空会自动生成并保存到数据目录。
CONNECTOR_CREDENTIALS_KEY=
# 可选：服务器出站代理，覆盖后端 IM/OAuth 的 HTTP 和 WebSocket 请求。
HTTPS_PROXY=
NO_PROXY=localhost,127.0.0.1,::1,control,nexus,nginx
EOF

make start
```

将 `nexus` 与 `nexus-control` 放在同级目录后打开 `http://localhost`。登录、成员和订阅运营仍在同一套 Nexus Web 中，账号、套餐与成员额度请求由 Control 处理，Nexus 只保留本地用量与运行时额度校验。Control 默认使用 SQLite，也可通过 `CONTROL_DATABASE_DRIVER=postgres` 和 `CONTROL_DATABASE_URL` 使用 PostgreSQL。若要在页面创建首个 owner，留空 `AUTH_INIT_OWNER_PASSWORD`，设置至少 32 个字符的 `CONTROL_SETUP_TOKEN`，再打开 `/setup`。默认 compose 只暴露 HTTP；生产 HTTPS 建议在外层网关或负载均衡上终止 TLS，再转发到该 HTTP 入口。已有 Web 用户切换前需按 [Control 迁移文档](./docs/operations/control-migration.md) 导入账号。

IM 通道机器人凭据建议在 Web App 的「能力 / IM 通道」里配置。容器启动时会从数据库重新加载这些配置；`.env` 里的 `DISCORD_BOT_TOKEN` 和 `TELEGRAM_BOT_TOKEN` 只作为历史系统级兜底入口保留。

Docker 复用宿主本地代理时，`127.0.0.1` / `localhost` 代理地址默认会在容器入口改写为 `host.docker.internal`。如果容器需要和桌面 App `.env` 不同的值，可使用 `NEXUS_DOCKER_HTTPS_PROXY`、`NEXUS_DOCKER_HTTP_PROXY`、`NEXUS_DOCKER_ALL_PROXY`、`NEXUS_DOCKER_NO_PROXY` 或 `NEXUS_DOCKER_DATABASE_URL` 单独覆盖。

启用 IM 通道时，同一个数据库建议只运行一个后端 worker。个人微信 iLink、Telegram 轮询、Discord Gateway、钉钉 Stream 和飞书长连接都维护进程内连接；同库多副本会导致重复轮询，或一个副本抢走另一个副本的更新。

如果不是 Docker 部署，需要自己生成 connector 凭据加密密钥：

```bash
openssl rand -base64 32
```

### 本地开发

首次安装依赖，并在本地 `.env` 至少设置一次初始 owner：

```bash
make install
```

```env
AUTH_INIT_OWNER_USERNAME=admin
AUTH_INIT_OWNER_PASSWORD=your-local-password
```

之后 Web 联调只需：

```bash
make dev
```

`make dev` 会同时启动同级的 `nexus-control`、后端与前端。Control 在 `http://localhost:8020`，默认数据目录为 `~/.nexus/control`；后端在 `http://localhost:8010`，前端开发服务在 `http://localhost:3000`。

Windows 开发需要 PowerShell 7（pwsh）、GNU Make、Go、Node.js 和项目固定版本的 pnpm。在 PowerShell 中同样执行 make dev；Ctrl+C 会停止本次启动的子服务。可用 make dev BACKEND_PORT=8011 WEB_PORT=3001 CONTROL_PORT=8021 修改端口。nexus-control 应放在本仓同级目录。dev-nxs、run-control、run-backend、run-web、prepare-dev-runtime-cli 和 install 也支持 Windows 原生启动。平台专用打包和基于 shell 的检查命令仍需各自的运行环境。

只有需要分别挂调试器时，才在三个终端依次运行 `make run-control`、`make run-backend` 和 `make run-web`。服务器部署统一使用上面的 Docker `make start`，避免缺少 `/auth/v1` 同源网关的手工源码部署。


---

## nxs 运行配置与记忆维护

Nexus 会把每个 Agent 的非敏感运行默认值投影到 `<workspace>/.nexus/settings.json`。Provider 凭据仍保留在 Nexus，只在拉起 runtime 子进程时注入，不会持久化到 Agent workspace。

AutoDream 不属于用户 Automation。Nexus 负责时钟、进程生命周期、全局并发、失败重试和 provider 解析；bridge 传递可取消的 `TryAutoDream` 控制请求；nxs 最终负责 settings、执行资格、跨进程锁、模型调用和记忆写入。control 结果直接暴露写入路径，普通后台写入则在下一次主 query 以可持久化的 `system/memory_saved` 事件返回。Agent settings 默认启用 Summary、AutoMemory 和 AutoDream，三者都复用当前 Agent provider 及其后台模型。

---

## 核心概念

| 概念 | 说明 |
|------|------|
| **Agent** | 系统成员。有身份、工作区、技能和运行时维护的记忆文件 |
| **Room** | 协作容器。Agent 和人在共享上下文里一起工作 |
| **DM** | 与单个 Agent 的持续会话，运行状态完整保留 |
| **Goal** | 可跨轮次持续推进的持久目标，不要求同时存在工作图 |
| **工作图（WorkGraph）** | 由 Execution 与已物化 Plan 构成的、持久化的责任关系图 |
| **运行图（Runtime Graph）** | Agent、Subagent、Tool、Gate 与重试活动的内部事实，不等同于工作图 |
| **Workspace** | 每个 Agent 独立的文件目录，自主沉淀工作产出 |
| **Skill** | Agent 可启用的能力扩展；平台内置项共享全局源，自定义项按文件模型管理 |
| **Connector** | 管理 OAuth 应用配置与外部服务账号连接 |
| **主智能体** | 系统保留 Agent，负责默认入口与平台级编排 |

单独 Goal、无 Goal 工作图、Goal 绑定工作图是三种不同模式。存在 Goal 不代表已经存在受管工作图，普通运行活动也不会自动投影到工作图画布。当前语义见[执行编排规范](./docs/specs/execution-orchestration-spec.md)与[执行图投影规范](./docs/specs/execution-graph-spec.md)。

---

## 许可证

Apache License 2.0 · [LICENSE](./LICENSE)
