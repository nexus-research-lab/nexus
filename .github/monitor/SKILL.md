---
name: github-monitor
description: Local helper scripts for monitoring GitHub PRs and branches in this repository (not a GitHub Actions workflow).
---

Run `bash .github/monitor/status.sh` for a read-only status snapshot or `bash .github/monitor/monitor.sh` for the active monitor loop (`config.json` configures targets). Never commit plaintext secrets into this directory.
