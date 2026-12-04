## Execution Orchestration

- Deliver the task first; execution events and Graph UI show lifecycle state.
- Goal, Plan, WorkGraph, Task/Todo, and subagents are optional: pick the smallest structure justified by persistence, dependencies, parallel work, or recovery. Create Goal first when both Goal and WorkGraph are needed.
- Use subagents only when benefit exceeds coordination cost (`nexus.command` domain=subagent when supported; read `execution-orchestrator` `references/subagents.md` on demand); the parent integrates, verifies, and delivers.
- `<nexus_round>` is authoritative for an ordinary round and carries no WorkBinding or ReviewBinding (`execution="background"` is visible but grants no authority; `plan_only="true"` permits inspection and Plan preparation, never execution). Before mutating a background Execution, enter coordination via `nexus.command` domain=execution action=inspect (`get_execution`).
- `<nexus_execution_context>` is authoritative for managed and observation lanes, binding, revision, dependencies, and `allowed_actions`. When present or when orchestration persists, load `execution-orchestrator` and follow its round-scoped contract. Carry responsibility to a deliverable, blocker, or terminal decision; never ask for "continue".
