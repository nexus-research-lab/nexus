/**
 * INPUT: 无。
 * OUTPUT: 项目图标 `ProjectIcon`：上窄下宽两道横线叠在一只圆角托盘上，与 lucide 图标同一 24 网格、描边与圆角端点。
 * POS: 一级导航「项目」入口的图标；单个项目的身份用 ProjectAvatar。消费者按 LucideIcon 使用，不另画同类 SVG。
 */
import { createLucideIcon } from "lucide-react";

export const ProjectIcon = createLucideIcon("project", [
  ["path", { d: "M7 3h10", key: "top" }],
  ["path", { d: "M5 7h14", key: "middle" }],
  ["rect", { height: "10", key: "tray", rx: "2", width: "18", x: "3", y: "11" }],
]);
