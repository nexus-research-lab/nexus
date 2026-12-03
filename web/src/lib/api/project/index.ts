/**
 * Project API
 *
 * - `project-api.ts` 负责 `/projects` 系列接口：项目增删改查（修改带 revision）、附加上下文文件、服务端候选工作目录、「转为项目」的目标草拟、
 *   工作目录的只读浏览，以及项目记忆的快照、读取、条件写入与删除。
 * - 工作目录与记忆沿用 workspace 的条目、正文与 revision 形状，错误 code 为 `workspace.*`；项目自身错误为 `project.*`。
 *
 * L2 | 父级: lib/api/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 lib/api/index.ts（L2）
 */
export {};
