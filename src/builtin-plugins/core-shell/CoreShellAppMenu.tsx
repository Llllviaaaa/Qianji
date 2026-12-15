/**
 * The application menu: one ⋯ button in the title row, as in Orca. It opens the
 * list of menus (文件, 编辑, 视图, 帮助, and 工具 when a plugin adds one); each
 * entry opens its own items beside the list. Items and shortcuts are the ones
 * the text menubar used to hold.
 */
import { useState } from "react";
import { ChevronRight, Ellipsis } from "lucide-react";
import {
  useFrontendService,
  useMenusState,
  useSessionState,
  useThemeState,
  useWorkspaceState,
  type ClientMenuLocation,
  type ResolvedMenuItem,
} from "@qianji/client";
import type { Context } from "@deepseek-ai/cordis";
import { TRANSCRIPT_DENSITY_LABELS, TRANSCRIPT_DENSITY_ORDER } from "./shellHelpers";
import { useDismissMenu } from "./useDismissMenu";
import { useSlotRegistryVersion } from "./useSlotRegistryVersion";

/** The menu's padding, so an entry and the first item of its items share a baseline. */
const SUB_MENU_PADDING = 6;

type AppMenuKey = "file" | "edit" | "view" | "help" | "tools";

const BUILTIN_MENUS: readonly AppMenuKey[] = ["file", "edit", "view", "help"];
const MENU_LABELS: Readonly<Record<AppMenuKey, string>> = {
  file: "文件",
  edit: "编辑",
  view: "视图",
  help: "帮助",
  tools: "工具",
};

function renderPluginMenuItems<L extends ClientMenuLocation>(
  items: readonly ResolvedMenuItem<L>[],
  onClose: () => void,
  withSeparator: boolean,
) {
  if (items.length === 0) return null;
  return (
    <>
      {withSeparator && <div className="menu-separator" />}
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          className={item.danger ? "danger" : undefined}
          disabled={item.disabled}
          data-qj-plugin={item.pluginId ?? "builtin"}
          onClick={() => {
            onClose();
            item.select();
          }}
        >
          {item.label}
          {item.shortcut ? `  ${item.shortcut}` : ""}
        </button>
      ))}
    </>
  );
}

export function CoreShellAppMenu({
  ctx,
  cwd,
  sessionFile,
  sidebarVisible,
  onToggleSidebar,
  showWorkbenchStage,
  onCloseWindow,
}: {
  readonly ctx?: Context;
  readonly cwd: string;
  readonly sessionFile: string | null;
  readonly sidebarVisible: boolean;
  readonly onToggleSidebar: () => void;
  /** Workbench panels live on the Agent stage, so opening one leaves settings, pages and the Bot. */
  readonly showWorkbenchStage: () => void;
  /** Closes the desktop window; the menu does not detect the desktop shell itself. */
  readonly onCloseWindow: () => void;
}) {
  const navigationService = useFrontendService("navigationService", ctx);
  const workspaceService = useFrontendService("workspaceService", ctx);
  const workbenchService = useFrontendService("workbenchService", ctx);
  const themeService = useFrontendService("themeService", ctx);
  const menuService = useFrontendService("menuService", ctx);

  const sessionSnap = useSessionState(ctx);
  useWorkspaceState(ctx);
  const themeSnap = useThemeState(ctx);
  useMenusState(ctx);

  const slotsRegistry = ctx?.slots?.registry;
  useSlotRegistryVersion(slotsRegistry);
  const hasWebPreview = (slotsRegistry?.getKeyedCandidates("workbench.panes", "preview").length ?? 0) > 0;

  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState<AppMenuKey | null>(null);
  // Where the open entry sits in the list, so its items open level with it.
  const [subOffset, setSubOffset] = useState(0);

  const connected = sessionSnap?.connection === "running";
  const hasMessages = (sessionSnap?.messages.length ?? 0) > 0;
  const transcriptDensity = themeSnap?.transcriptDensity ?? "normal";

  const closeMenu = () => {
    setOpen(false);
    setSub(null);
  };
  useDismissMenu(open, ".app-menu-bar", closeMenu);

  const hasToolsMenu = menuService?.hasItems("menubar.tools") ?? false;
  const menus: readonly AppMenuKey[] = hasToolsMenu ? [...BUILTIN_MENUS, "tools"] : BUILTIN_MENUS;

  const getMenuItems = (location: Extract<ClientMenuLocation, `menubar.${string}`>) =>
    menuService?.getItems(location, { cwd, sessionFile }) ?? [];

  const handleToggleSidebar = onToggleSidebar;

  return (
    <div className="app-menu-bar">
      <button
        type="button"
        className={`app-menu-trigger${open ? " active" : ""}`}
        aria-label="应用菜单"
        aria-haspopup="menu"
        aria-expanded={open}
        title="应用菜单"
        onClick={() => (open ? closeMenu() : setOpen(true))}
      >
        <Ellipsis size={15} strokeWidth={1.75} aria-hidden="true" />
      </button>

      {open && (
        <div className="app-menu-dropdown menu-root" role="menu" aria-label="应用菜单">
          {menus.map((menu) => (
            <button
              key={menu}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={sub === menu}
              className={`app-menu-entry${sub === menu ? " active" : ""}`}
              onMouseEnter={(event) => {
                setSub(menu);
                setSubOffset(event.currentTarget.offsetTop);
              }}
              onClick={(event) => {
                setSub(menu);
                setSubOffset(event.currentTarget.offsetTop);
              }}
            >
              <span>{MENU_LABELS[menu]}</span>
              <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}

      {open && sub !== null && (
        <div
          className={`app-menu-dropdown menu-sub menu-${sub}`}
          role="menu"
          aria-label={MENU_LABELS[sub]}
          style={{ top: `calc(100% + 4px + ${Math.max(0, subOffset - SUB_MENU_PADDING)}px)` }}
        >
        {sub === "file" && (
          <>
            <button
              type="button"
              onClick={() => {
                closeMenu();
                navigationService?.closeSettings();
                navigationService?.navigate({ kind: "home", workspace: cwd });
              }}
            >
              新对话
            </button>
            <button
              type="button"
              onClick={() => {
                closeMenu();
                navigationService?.closeSettings();
                void workspaceService?.pickFolder().then((selected) => {
                  if (selected) {
                    navigationService?.navigate({ kind: "home", workspace: selected });
                  }
                });
              }}
            >
              打开项目...
            </button>
            <button
              type="button"
              disabled={cwd === ""}
              onClick={() => {
                closeMenu();
                void workspaceService?.openWorkspaceInPreferredEditor(cwd);
              }}
            >
              打开工作区目录  Ctrl+Shift+O
            </button>
            <button
              type="button"
              disabled={!connected || !hasMessages}
              onClick={() => {
                closeMenu();
                void navigationService?.requestExportMarkdown();
              }}
            >
              导出为 Markdown...
            </button>
            {renderPluginMenuItems(getMenuItems("menubar.file"), closeMenu, true)}
            <div className="menu-separator" />
            <button
              type="button"
              onClick={() => {
                closeMenu();
                void (navigationService?.requestAppQuit() ?? Promise.resolve(false)).then((handled) => {
                  if (!handled) onCloseWindow();
                });
              }}
            >
              退出
            </button>
          </>
        )}

        {sub === "edit" && (
          <>
            <button
              type="button"
              onClick={() => {
                closeMenu();
                if (typeof document !== "undefined") document.execCommand("undo");
              }}
            >
              撤销
            </button>
            <button
              type="button"
              onClick={() => {
                closeMenu();
                if (typeof document !== "undefined") document.execCommand("redo");
              }}
            >
              重做
            </button>
            <div className="menu-separator" />
            <button
              type="button"
              onClick={() => {
                closeMenu();
                if (typeof document !== "undefined") document.execCommand("selectAll");
              }}
            >
              全选
            </button>
            {renderPluginMenuItems(getMenuItems("menubar.edit"), closeMenu, true)}
          </>
        )}

        {sub === "view" && (
          <>
            <button
              type="button"
              onClick={() => {
                closeMenu();
                handleToggleSidebar();
              }}
            >
              {sidebarVisible ? "隐藏侧栏" : "显示侧栏"}
            </button>
            {TRANSCRIPT_DENSITY_ORDER.map((density) => (
              <button
                key={density}
                type="button"
                onClick={() => {
                  closeMenu();
                  void themeService?.setTranscriptDensity(density);
                }}
              >
                对话{TRANSCRIPT_DENSITY_LABELS[density]}
                {transcriptDensity === density ? " ✓" : ""}
                {density === "normal" ? "  Ctrl+O" : ""}
              </button>
            ))}
            <div className="menu-separator" />
            <button
              type="button"
              onClick={() => {
                closeMenu();
                showWorkbenchStage();
                workbenchService?.toggleInspector();
              }}
            >
              右侧工作台  Ctrl+Alt+B
            </button>
            <button
              type="button"
              onClick={() => {
                closeMenu();
                showWorkbenchStage();
                workbenchService?.toggleTerminalShortcutPanel();
              }}
            >
              集成终端  Ctrl+J
            </button>
            {hasWebPreview && (
              <button
                type="button"
                onClick={() => {
                  closeMenu();
                  showWorkbenchStage();
                  workbenchService?.openPane("preview");
                }}
              >
                浏览器  Ctrl+T
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                closeMenu();
                navigationService?.openSettings("appearance");
              }}
            >
              外观设置
            </button>
            <div className="menu-separator" />
            <button
              type="button"
              onClick={() => {
                closeMenu();
                navigationService?.closeSettings();
                navigationService?.navigate({ kind: "hub", view: "plugins" });
              }}
            >
              扩展插件
            </button>
            {renderPluginMenuItems(getMenuItems("menubar.view"), closeMenu, true)}
          </>
        )}

        {sub === "help" && (
          <>
            <button
              type="button"
              onClick={() => {
                closeMenu();
                void workspaceService?.openExternal("https://github.com/Llllviaaaa/Qianji");
              }}
            >
              项目主页
            </button>
            <button
              type="button"
              onClick={() => {
                closeMenu();
                window.dispatchEvent(new Event("qianji:open-update-center"));
              }}
            >
              检查更新
            </button>
            <button
              type="button"
              onClick={() => {
                closeMenu();
                showWorkbenchStage();
                workbenchService?.openSummary("diagnostics");
              }}
            >
              诊断日志
            </button>
            {renderPluginMenuItems(getMenuItems("menubar.help"), closeMenu, true)}
          </>
        )}

        {sub === "tools" && renderPluginMenuItems(getMenuItems("menubar.tools"), closeMenu, false)}
        </div>
      )}
    </div>
  );
}
