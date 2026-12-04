/**
 * 主窗口「产出」面板
 *
 * Nexus 用 deliver_files 交付给你的文件都收在这里，后台任务交付的也算；同一路径只留最近一次。
 *
 * - `deliverables-resource.ts`：交付列表快照。首个订阅者读取 `/main/deliverables`，`resource_changed{resource: "deliverables"}` 推送触发单飞重读（在途再失效只补读一次），不轮询；面板隐藏时不读推送、重新可见时补读；owner 代次推进时回到加载态并丢弃旧响应。
 * - `deliverables-panel.tsx`：右侧工作台「产出」标签。最近的在上，每行是文件图标、文件名、时间，第二行是来源（后台任务标题，主窗口自己交付的是「来自对话」）；点一行在工作台「文件」标签打开预览。空态只有一句话。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
