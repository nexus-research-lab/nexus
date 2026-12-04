/**
 * 主窗口「产出」面板
 *
 * Nexus 用 deliver_files 交付给你的文件都收在这里，后台任务交付的也算；同一路径只留最近一次。
 *
 * - `deliverables-resource.ts`：交付列表快照。首个订阅者读取 `/main/deliverables`，`resource_changed{resource: "deliverables"}` 推送触发单飞重读（在途再失效只补读一次），不轮询；面板隐藏时不读推送、重新可见时补读；owner 代次推进时回到加载态并丢弃旧响应。
 * - `deliverables-model.ts`：行标题（去掉扩展名的文件名）、类型文案（复用工作区预览的扩展名表，未知类型用大写扩展名）、缩略图形态与文档摘要解析（Markdown 标题作行标题，网页取 `<title>`）。
 * - `deliverable-snippet.ts`：文档、文本与网页开头 2 KiB 的摘要，按交付版本缓存，owner 切换时清空。
 * - `deliverable-thumbnail.tsx`：行左侧的纸张缩略图（白底细边）：图片显示原图，文档与文本显示开头几行，其余显示文件类型图标。
 * - `deliverables-panel.tsx`：右侧工作台「产出」标签。最近的在上，每行是缩略图、标题与「类型 · 时间」，来自后台任务的悬停提示任务标题；点一行在工作台「文件」标签打开预览。空态只有一句话。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
