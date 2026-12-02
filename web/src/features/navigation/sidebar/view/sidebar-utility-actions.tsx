// INPUT: 侧栏展开状态、账号资料、可见系统动作、路由状态与动作命令。
// OUTPUT: 导航轨底部唯一头像按钮及其从右侧弹出的账号菜单（身份头部、个人资料、设置、引导与有效登录/退出）；品牌栏折叠动作。
// POS: 宽侧栏系统动作视图；权限由上层决定，桌面更新入口在目录底部的 SidebarUpdateCard。

import {
  CircleHelp,
  CircleUserRound,
  LogIn,
  LogOut,
  PanelLeft,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { AppRouteBuilders } from "@/shared/navigation/route-paths";
import { SIDEBAR_TOUR_ANCHORS } from "@/features/onboarding/tours/sidebar-navigation-tour";
import { UiIconButton } from "@/shared/ui/button/button";
import { UiAgentAvatar } from "@/shared/ui/display/avatar";
import { UiActionMenu, type UiActionMenuItem } from "@/shared/ui/menu/action-menu";

import type { SidebarUtilityLabels } from "./sidebar-wide-panel-types";

export interface SidebarUtilityActionsProps {
  accountName: string;
  accountAvatar?: string | null;
  /** 账号菜单头部的次要身份信息（组织或用户名）；缺省时只显示名称。 */
  accountDetail?: string | null;
  guideOpen: boolean;
  labels: SidebarUtilityLabels;
  onCollapse: () => void;
  onExpand: () => void;
  onLogin: () => void;
  onLogout: () => void;
  onOpenGuide: () => void;
  settingsActive: boolean;
  showLogin: boolean;
  showLogout: boolean;
  showPanelToggle: boolean;
  showSettings: boolean;
}

interface SidebarPanelToggleActionProps {
  labels: Pick<SidebarUtilityLabels, "collapse" | "expand">;
  onCollapse: () => void;
  onExpand: () => void;
  showPanelToggle: boolean;
  variant: "rail" | "panel";
}

export function SidebarPanelToggleAction(
  props: SidebarPanelToggleActionProps,
) {
  if (!props.showPanelToggle) {
    return null;
  }
  return (
    <UtilityButton
      // 展开与收起共用无箭头的 PanelLeft，与右侧工作台的 PanelRight 开关对称。
      icon={PanelLeft}
      label={
        props.variant === "rail" ? props.labels.expand : props.labels.collapse
      }
      onClick={props.variant === "rail" ? props.onExpand : props.onCollapse}
    />
  );
}

export function SidebarAccountMenu(props: SidebarUtilityActionsProps) {
  const navigate = useNavigate();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuWidth, setMenuWidth] = useState(MENU_FALLBACK_WIDTH);
  const items: UiActionMenuItem[] = [...(props.showSettings ? [{
    value: "personal",
    label: props.labels.profile,
    icon: <CircleUserRound aria-hidden="true" className="h-4 w-4" />,
  }, {
    value: "settings",
    label: props.labels.settings,
    icon: <Settings aria-hidden="true" className="h-4 w-4" />,
    active: props.settingsActive,
  }] : [])];
  const footerItems: UiActionMenuItem[] = [{
    value: "guide",
    label: props.labels.guide,
    icon: <CircleHelp aria-hidden="true" className="h-4 w-4" />,
    active: props.guideOpen,
  }, ...(props.showLogin ? [{
    value: "login",
    label: props.labels.login,
    icon: <LogIn aria-hidden="true" className="h-4 w-4" />,
  }] : []), ...(props.showLogout ? [{
    value: "logout",
    label: props.labels.logout,
    icon: <LogOut aria-hidden="true" className="h-4 w-4" />,
  }] : [])];

  // 头像中心到窗口底边的距离等于到窗口左边的距离（导航轨半宽），与窗口圆角同心：半轨宽（24px + 留白/2）− 18px 头像半径 − 6px 轨道底部留白。
  return (
    <div className="flex shrink-0 justify-center pb-[calc(var(--sidebar-shell-leading-padding,4px)/2)] pt-2">
      <UiIconButton
        ref={anchorRef}
        data-tour-anchor={SIDEBAR_TOUR_ANCHORS.restart}
        aria-label={props.accountName}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        className="relative"
        onClick={() => {
          if (!menuOpen && anchorRef.current) setMenuWidth(resolveAccountMenuWidth(anchorRef.current));
          setMenuOpen(!menuOpen);
        }}
        size="lg"
        tooltip={menuOpen ? null : props.accountName}
      >
        <UiAgentAvatar aria-hidden="true" avatar={props.accountAvatar} className="rounded-full" name={props.accountName} size="sm" />
      </UiIconButton>
      <UiActionMenu
        anchorRef={anchorRef}
        ariaLabel={props.accountName}
        isOpen={menuOpen}
        header={
          <div className="flex min-w-0 items-center gap-2.5">
            <UiAgentAvatar aria-hidden="true" avatar={props.accountAvatar} className="rounded-full" name={props.accountName} size="sm" />
            <div className="min-w-0">
              <div className="ui-type-control truncate text-(--text-strong)" title={props.accountName}>{props.accountName}</div>
              {props.accountDetail ? (
                <div className="ui-type-metadata truncate text-(--text-muted)" title={props.accountDetail}>{props.accountDetail}</div>
              ) : null}
            </div>
          </div>
        }
        items={items}
        footerItems={footerItems}
        minWidth={menuWidth}
        placement="right"
        onClose={() => setMenuOpen(false)}
        onSelect={(value) => {
          if (value === "settings") navigate(AppRouteBuilders.settings());
          if (value === "personal") navigate(AppRouteBuilders.settings("personal"));
          if (value === "login") props.onLogin();
          if (value === "logout") props.onLogout();
          if (value === "guide") props.onOpenGuide();
        }}
      />
    </div>
  );
}

const MENU_FALLBACK_WIDTH = 220;
const MENU_MIN_WIDTH = 184;
/** 共享锚定浮层与锚点之间的间距。 */
const MENU_ANCHOR_GAP = 6;

/**
 * 菜单左侧与头像的视觉间距（按钮内边距 + 浮层间距）在右侧对侧栏外缘复刻一次，
 * 让菜单两侧留白相等：宽度 = 侧栏右缘 − 头像按钮右缘 − 2 × 视觉间距 + 按钮内边距。
 */
function resolveAccountMenuWidth(anchor: HTMLElement): number {
  const shell = anchor.closest(".sidebar-panel-shell");
  if (!shell) return MENU_FALLBACK_WIDTH;
  const anchorRect = anchor.getBoundingClientRect();
  const avatar = anchor.firstElementChild?.getBoundingClientRect();
  const visualGap = (avatar ? anchorRect.right - avatar.right : 0) + MENU_ANCHOR_GAP;
  const width = shell.getBoundingClientRect().right - visualGap - (anchorRect.right + MENU_ANCHOR_GAP);
  return Math.max(MENU_MIN_WIDTH, Math.round(width));
}

function UtilityButton({
  active,
  icon: Icon,
  iconClassName = "h-4 w-4",
  label,
  onClick,
  strokeWidth,
}: {
  active?: boolean;
  icon: LucideIcon;
  iconClassName?: string;
  label: string;
  onClick: () => void;
  strokeWidth?: number;
}) {
  return (
    <UiIconButton
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      shape="round"
      size="md"
      tooltip={label}
    >
      <Icon aria-hidden="true" className={iconClassName} strokeWidth={strokeWidth} />
    </UiIconButton>
  );
}
