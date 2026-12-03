// INPUT: Room 右栏类型、受控宽度百分比、窄屏标识与拖拽命令。
// OUTPUT: 统一封装分隔条、宽度计算与容器语义的 Room 右栏外壳。
// POS: 本地与在线 Room 共用的右栏几何容器；不持有业务面板状态。

import { useEffect, type ReactNode } from "react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { PanelResizeHandle } from "@/shared/ui/layout/panel-resize-handle";

import type { RoomSidePanelKind } from "./room-side-panel-width";
import { useRoomSidePanelResize } from "./use-room-side-panel-resize";

interface RoomSidePanelContainerProps {
  ariaLabel?: string;
  children: ReactNode;
  compact?: boolean;
  /** 收起保活：视觉与交互完全隐藏，同时保持内部 Terminal/Browser/Files 实例不卸载。 */
  hidden?: boolean;
  kind: RoomSidePanelKind;
  onResizingChange?: (resizing: boolean) => void;
  onSidePanelWidthChange: (percent: number) => void;
  sidePanelWidthPercent: number;
  /** 只在宽屏（lg）显示：分隔条与面板同步隐藏，不留下没有面板的拖动条。 */
  wideOnly?: boolean;
}

export function RoomSidePanelContainer({
  ariaLabel,
  children,
  compact = false,
  hidden = false,
  kind,
  onResizingChange,
  onSidePanelWidthChange,
  sidePanelWidthPercent,
  wideOnly = false,
}: RoomSidePanelContainerProps) {
  const { t } = useI18n();
  const resize = useRoomSidePanelResize(
    kind,
    sidePanelWidthPercent,
    onSidePanelWidthChange,
  );

  useEffect(() => {
    onResizingChange?.(resize.isDragging);
    return () => {
      if (resize.isDragging) {
        onResizingChange?.(false);
      }
    };
  }, [onResizingChange, resize.isDragging]);

  if (compact) {
    return <aside className="contents">{children}</aside>;
  }

  return (
    <>
      {!hidden ? (
        <PanelResizeHandle
          className={wideOnly ? "hidden lg:block" : undefined}
          ariaLabel={t(
            kind === "thread"
              ? "room.resize_thread_panel"
              : "room.resize_auxiliary_panel",
          )}
          control={resize.control}
          controls={resize.panelId}
          onResizeStart={resize.startDragging}
          variant="divider"
        />
      ) : null}

      <section
        aria-hidden={hidden || undefined}
        aria-label={ariaLabel}
        hidden={hidden}
        id={resize.panelId}
        ref={resize.panelRef}
        className={cn(
          "nexus-room-surface-side-panel relative flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden",
          wideOnly && "hidden lg:flex",
          hidden && "hidden",
        )}
        style={hidden ? undefined : {
          width: `${sidePanelWidthPercent}%`,
          ...resize.widthStyle,
        }}
      >
        {children}
      </section>
    </>
  );
}
