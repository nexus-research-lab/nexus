import type { LucideIcon } from "lucide-react";

export type SidebarPrimaryTab = "chat" | "contacts" | "projects" | "capabilities";

export interface SidebarPrimaryTabItem {
  anchor: string;
  badgeCount: number;
  icon: LucideIcon;
  key: SidebarPrimaryTab;
  label: string;
}

export interface SidebarPinnedConversationItem {
  active: boolean;
  avatar?: string;
  avatarName?: string;
  roomType?: "dm" | "room";
  members?: { id: string; name: string; avatar?: string }[];
  conversationId: string;
  key: string;
  roomId: string;
  route: string;
  title: string;
}

export type SidebarPinnedConversationPlacement = "after" | "before";

export interface SidebarUtilityLabels {
  collapse: string;
  expand: string;
  guide: string;
  login: string;
  logout: string;
  profile: string;
  settings: string;
}
