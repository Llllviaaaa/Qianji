/**
 * A session row's right-click menu, drawn by the system so it can reach past the window's edge
 * (`sidebarSessionContextMenu.ts`). Where there is no system menu (a browser), the sidebar's own
 * menu opens at the pointer instead. The row's ⋯ button keeps the sidebar's own menu.
 */
import type { MouseEvent as ReactMouseEvent } from "react";
import { sameLocalPath } from "@qianji/protocol";
import type { Context } from "@deepseek-ai/cordis";
import { formatSessionTitle, type SidebarSessionItem } from "./sidebarHelpers";
import type { SidebarMenuPlacement } from "./sidebarPopover";

type MenuServiceInstance = Context["menuService"];

/** The parts of the sidebar's state the menu reads and acts on. */
export interface SessionContextMenuHost {
  readonly pinnedFiles: readonly string[];
  readonly setProjectMenu: (next: null) => void;
  readonly setFilterMenuOpen: (next: boolean) => void;
  readonly setThreadMenu: (next: ({ session: SidebarSessionItem } & SidebarMenuPlacement) | null) => void;
  readonly setEditingProject: (next: null) => void;
  readonly setEditingSessionFile: (next: string | null) => void;
  readonly setSessionTitleDraft: (next: string) => void;
  readonly togglePinned: (file: string) => void;
  readonly handleArchiveSession: (session: SidebarSessionItem) => void;
  readonly handleDeleteSession: (session: SidebarSessionItem) => void;
}

export function openSessionContextMenu(
  event: ReactMouseEvent<HTMLElement>,
  placement: SidebarMenuPlacement,
  session: SidebarSessionItem,
  host: SessionContextMenuHost,
  menuService: MenuServiceInstance | undefined,
): void {
  event.preventDefault();
  event.stopPropagation();
  host.setProjectMenu(null);
  host.setFilterMenuOpen(false);
  host.setThreadMenu(null);
  const openInPage = () => host.setThreadMenu({ session, ...placement });
  if (menuService === undefined) {
    openInPage();
    return;
  }
  const pinned = host.pinnedFiles.some((file) => sameLocalPath(file, session.file));
  const pluginItems = menuService.getItems("sidebar.thread", {
    cwd: session.cwd,
    sessionFile: session.file,
    title: formatSessionTitle(session),
  });
  void menuService.popupNative([
    {
      label: "重命名对话",
      select: () => {
        host.setEditingProject(null);
        host.setEditingSessionFile(session.file);
        host.setSessionTitleDraft(formatSessionTitle(session));
      },
    },
    { label: pinned ? "取消置顶对话" : "置顶对话", select: () => host.togglePinned(session.file) },
    { label: "归档对话", select: () => host.handleArchiveSession(session) },
    ...(pluginItems.length > 0 ? [{ kind: "separator" as const }, ...menuService.nativeEntries(pluginItems)] : []),
    { kind: "separator" },
    { label: "删除对话", select: () => host.handleDeleteSession(session) },
  ]).then((shown) => {
    if (!shown) openInPage();
  });
}
