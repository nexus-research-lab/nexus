---
name: github-monitor
description: 本仓库 GitHub PR 与分支巡检辅助脚本（非 GitHub Actions 工作流）。
---

执行 `bash .github/monitor/status.sh` 查看只读状态快照，或执行 `bash .github/monitor/monitor.sh` 运行巡检循环（监控目标配置在 `config.json`）。禁止向本目录提交明文密钥。
