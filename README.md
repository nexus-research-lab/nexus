<div align="center">

# Nexus

[![Go 1.26+](https://img.shields.io/badge/go-1.26+-00ADD8.svg)](https://go.dev/)
[![Node.js 22+](https://img.shields.io/badge/node-22+-339933.svg)](https://nodejs.org/)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-yellow.svg)](https://www.apache.org/licenses/LICENSE-2.0)

<p align="center">
  <a href="./README_zh.md">中文</a> | <strong>English</strong>
</p>

</div>

---

<div align="center">
<img src="docs/images/nexus.gif" alt="Nexus workspace" width="100%">
</div>

---

## Overview

Nexus is an open-source Agent workspace for individuals, research teams, and developers—bringing a personal assistant, directory-scoped projects, and multi-agent team collaboration into one place:

- **Main window front desk & background tasks**: one persistent main conversation answers quick asks immediately while delegating coding, research, and file generation to parallel background threads (with automatic thread reuse), collecting final files in the right-hand Outputs panel for instant preview
- **Projects**: bind a local or workspace directory with standing project instructions, attached context files, isolated project memory, scheduled tasks, and project threads for long-running work on one codebase or folder
- **Multi-agent Room collaboration**: organize independently named agents—each with its own workspace and file-based memory—inside Rooms to divide work, hand off, review, and track progress with Goals and WorkGraphs
- **Persistent memory & proactive execution**: the bundled `nxs` runtime maintains `MEMORY.md` and `memory/` topic files (plus `SOUL.md` for main-agent voice tuning), paired with scheduled tasks, one-shot `follow_up` reminders, and quiet Echo checks
- **Desktop & external integrations**: built-in workbench browser and multi-profile Chrome extension (code mode), desktop Computer Use (CUA), bundled office Skills (Word, PDF, PowerPoint, Excel), and Connectors for Feishu Docs, DingTalk AI Tables, Tencent Docs, Yuque, and custom MCP servers

Nexus unifies personal assistance, project workspaces, multi-agent collaboration, and external tool integrations behind an open runtime architecture.

---

## Architecture

<div align="center">
<img src="./docs/images/nexus-architecture-diagram.svg" alt="Nexus technical architecture" width="100%">
</div>

<p align="center">
  <a href="./docs/nexus-architecture-blueprint.md">Architecture guide</a> ·
  <a href="./docs/README.md">Documentation index</a>
</p>

---

## Features

| **Category** | **Capabilities** | **Benefit** |
|--------------|------------------|-------------|
| **Main Window & Background Tasks** | Persistent front desk, automatic parallel/reused background threads, and Tasks / Outputs panels | Instant replies in main chat while heavy work runs in parallel with previewable deliverables |
| **Projects** | Bound work directory, standing instructions, attached context, isolated project memory, and project threads | Long-running work scoped cleanly to one repository or folder without mixing memories |
| **Agents & Room Collaboration** | Independent identities, workspaces, file memory, Room @mentions, reviews, and WorkGraphs | Clear multi-role division of work with durable handoff context |
| **Proactive Execution** | Scheduled tasks, one-shot `follow_up` checks, and quiet Echo runs | Work keeps moving automatically and only interrupts when something needs your attention |
| **Desktop, Skills & Connectors** | Workbench browser, multi-profile Chrome extension, Computer Use (CUA), Skills, and MCP | Connects local files, web apps, native desktop apps, and external business systems |
| **Deployment Flexibility** | Web UI, Docker/source server deployment, and native macOS/Windows desktop apps | Fits local personal workflows and shared team deployments |

---

## Quick Start

### Choose an Agent runtime backend

Nexus supports two Agent runtime backends: `nxs` and `claude`. Official Nexus
releases bundle `nxs` as the default closed-source runtime executable; its Go
implementation is not part of this repository. The product treats it as a
replaceable subprocess behind the open-source Agent SDK Bridge contract.

`nxs` supports Anthropic Messages, OpenAI Chat Completions, and OpenAI
Responses. Responses Providers are available only to `nxs`; see the
[OpenAI Responses runtime guide](./docs/specs/openai-responses-runtime-spec.md)
for the public integration boundary.

The `claude` backend runs agents through Claude Code. Install Claude Code
separately, select the `claude` runtime, and make sure the executable is
available on the backend machine.

```bash
# macOS / Linux / WSL
curl -fsSL https://claude.ai/install.sh | bash

# Alternative npm install
npm install -g @anthropic-ai/claude-code
```

On Windows PowerShell:

```powershell
irm https://claude.ai/install.ps1 | iex
```

Or install with WinGet:

```powershell
winget install Anthropic.ClaudeCode
```

### Desktop Apps

- macOS Apple Silicon: `Nexus-macos-arm64-<version>-<build>.dmg`
- macOS Intel: `Nexus-macos-intel-<version>-<build>.dmg`
- Windows: `NexusSetup-<version>-<build>.exe`

Verify the matching `.sha256` file before installing. Desktop app data is stored under `~/.nexus`.

For macOS source debugging, run `make app-run`; the local Desktop principal does not depend on Control.

Computer Use is available in the macOS Apple Silicon/Intel and Windows x64 desktop settings. Nexus installs the pinned v0.2.0 runtime and verifies its release archive checksum. [Setup guide](docs/guides/computer-use.md).

### Server Deployment

#### Docker Deployment

Docker Compose is recommended for server deployment:

```bash
cat > .env <<'EOF'
AUTH_INIT_OWNER_PASSWORD=your-password
CONTROL_SERVICE_TOKEN=replace-with-openssl-rand-hex-32
HTTP_PORT=80
HOST_DATA_DIR=./data
# Optional: source deployments must set this manually; Docker generates and persists one when empty.
CONNECTOR_CREDENTIALS_KEY=
# Optional: allow authenticated users to add these private Skill registry hosts.
SKILLS_PRIVATE_SOURCE_ALLOWED_HOSTS=skills.example.com
# Optional: server-side outbound proxy for backend IM/OAuth HTTP and WebSocket requests.
HTTPS_PROXY=
NO_PROXY=localhost,127.0.0.1,::1,control,nexus,nginx
EOF

make start
```

Keep the `nexus` and `nexus-control` repositories in the same parent directory, then open `http://localhost`. The same Nexus Web app owns login, member, and subscription administration; it sends those same-origin authority requests to Control while Nexus retains local usage and runtime enforcement. Control uses SQLite by default and supports PostgreSQL through `CONTROL_DATABASE_DRIVER=postgres` plus `CONTROL_DATABASE_URL`. To create the first owner interactively, leave `AUTH_INIT_OWNER_PASSWORD` empty, set a 32+ character `CONTROL_SETUP_TOKEN`, and open `/setup`. The default compose stack only exposes HTTP; terminate production TLS at an outer gateway or load balancer and forward to this HTTP entrypoint. Existing Web users must complete the [Control migration](./docs/operations/control-migration.md) before switching.

Configure IM channel credentials in the web app under Capability / Channels. The container reloads saved channel configs from the database on startup; `DISCORD_BOT_TOKEN` and `TELEGRAM_BOT_TOKEN` in `.env` are only legacy system-level fallbacks.

When reusing a local host proxy for Docker, `127.0.0.1` / `localhost` proxy hosts are rewritten to `host.docker.internal` by default. Use `NEXUS_DOCKER_HTTPS_PROXY`, `NEXUS_DOCKER_HTTP_PROXY`, or `NEXUS_DOCKER_DATABASE_URL` when the container needs values that differ from the desktop app `.env`.

For non-Docker deployments, generate the connector credentials encryption key yourself:

```bash
openssl rand -base64 32
```

### Local Development

Install dependencies once, then configure the initial owner in your local `.env`:

```bash
make install
```

```env
AUTH_INIT_OWNER_USERNAME=admin
AUTH_INIT_OWNER_PASSWORD=your-local-password
```

After that, Web development is one command:

```bash
make dev
```

`make dev` starts the sibling `nexus-control`, backend, and frontend. Control runs at `http://localhost:8020` and stores data in `~/.nexus/control` by default; the backend starts at `http://localhost:8010`, and the frontend dev server at `http://localhost:3000`.

Windows development requires PowerShell 7 (pwsh), GNU Make, Go, Node.js and the pinned pnpm version. The same make dev command runs natively in PowerShell; Ctrl+C stops its child services. Ports can be changed with make dev BACKEND_PORT=8011 WEB_PORT=3001 CONTROL_PORT=8021. Keep nexus-control beside this checkout. make dev-nxs, run-control, run-backend, run-web, prepare-dev-runtime-cli and install also have native Windows implementations. Platform-specific packaging and shell-based validation targets retain their existing prerequisites.

Only run `make run-control`, `make run-backend`, and `make run-web` in separate terminals when attaching individual debuggers. Server deployment uses the Docker `make start` flow above so `/auth/v1` always has the required same-origin gateway.

---

## nxs Runtime Settings and Memory Maintenance

Nexus projects each Agent's non-secret runtime defaults into `<workspace>/.nexus/settings.json`. Provider credentials remain in Nexus and are injected only when the runtime subprocess starts; they are never persisted in the Agent workspace.

AutoDream is not a user automation. Nexus owns the clock, process lifecycle, concurrency, retries, and provider resolution; the bridge carries a cancellable `TryAutoDream` control request; nxs remains the final owner of settings, eligibility checks, cross-process locking, model execution, and memory writes. The control result exposes written paths, while ordinary background writes return as durable `system/memory_saved` events on the next main query. Agent settings enable Summary, AutoMemory, and AutoDream by default; all three reuse the active Agent provider with its configured background model.

---

## Core Concepts

| Concept | Description |
|---------|-------------|
| **Agent** | A workspace member with identity, workspace, skills, and runtime-managed memory files |
| **Room** | A collaboration space where agents and humans work in a shared context |
| **DM** | A persistent conversation with a single agent, preserving full runtime state |
| **Goal** | A durable objective that can continue across rounds without requiring a WorkGraph |
| **WorkGraph** | A managed, persisted responsibility graph built from an Execution and a materialized Plan |
| **Runtime Graph** | Internal evidence of Agent, Subagent, Tool, Gate, and retry activity; it is not itself a WorkGraph |
| **Workspace** | An isolated file directory where each agent stores its work output |
| **Skill** | A capability extension installed on an agent — built-in or custom |
| **Connector** | Manages OAuth app configurations and external service account connections |
| **Main Agent** | A reserved system agent responsible for default entry and platform-level orchestration |

Goal-only work, Goal-free WorkGraphs, and Goal-bound WorkGraphs are distinct modes. A Goal is not proof that a managed graph exists, and ordinary runtime activity is not promoted to the WorkGraph canvas. See the current [Execution orchestration specification](./docs/specs/execution-orchestration-spec.md) and [Execution graph projection specification](./docs/specs/execution-graph-spec.md).

---

## License

Apache License 2.0 · [LICENSE](./LICENSE)
