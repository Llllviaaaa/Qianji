/**
 * Settings modal host and default `settings.shell` implementation for `core-settings`
 * (`src/builtin-plugins/core-settings/CoreSettingsShell.tsx`).
 */
import { createPortal } from "react-dom";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  Bell,
  Boxes,
  Keyboard,
  Settings2,
  Cpu,
  Layers,
  Palette,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  useClientContext,
  useFrontendService,
  useNavigationState,
  useSessionState,
  useThemeState,
  useWorkspaceState,
} from "@qianji/client";
import {
  type CoreShellModalProps,
  type SettingsShellSlotProps,
  type SlotComponentProps,
} from "@qianji/client-slots";
import { Button, Dialog } from "@qianji/client-primitives";
import { CoreSettingsNav, type SettingsNavEntry } from "./CoreSettingsNav";
import { contributedSettings } from "./settingsEntries";
import { SettingsDirectoryContext, SettingsLinks, buildSettingsGroups } from "./settingsDirectory";
import { isFeaturePage } from "./featureCatalog";
import { useFeaturePages } from "./useFeaturePages";
import { resolveSlotRegistry } from "./resolveSlotRegistry";

export interface BuiltinSettingsPageMeta {
  readonly id: "general" | "appearance" | "shortcuts" | "notifications" | "advanced" | "providers" | "plugins" | "slots";
  readonly label: string;
  readonly heading: string;
  readonly subtitle: string;
  readonly wide: boolean;
}

export const BUILTIN_SETTINGS_PAGE_META: readonly BuiltinSettingsPageMeta[] = [
  { id: "general", label: "通用", heading: "通用", subtitle: "常规偏好、默认工作区、发送快捷键与运行行为", wide: false },
  { id: "appearance", label: "外观", heading: "外观", subtitle: "定制主题、界面显示比例、字体与消息阅读密度", wide: false },
  { id: "shortcuts", label: "快捷键", heading: "快捷键", subtitle: "调整常用操作的按键组合", wide: false },
  { id: "notifications", label: "通知", heading: "通知", subtitle: "设置何时接收桌面提醒", wide: false },
  { id: "advanced", label: "高级功能", heading: "高级功能", subtitle: "工作环境、恢复与诊断", wide: false },
  { id: "providers", label: "模型", heading: "模型", subtitle: "配置模型提供商、API 密钥、默认模型与思考强度", wide: false },
  { id: "plugins", label: "插件", heading: "插件", subtitle: "管理、配置和安装插件", wide: true },
  {
    id: "slots",
    label: "槽位接管",
    heading: "核心槽位与接管",
    subtitle: "查看核心界面槽位归属、切换冲突胜出插件或一键恢复内置默认",
    wide: true,
  },
];

const BUILTIN_PAGE_ID_SET = new Set<string>(BUILTIN_SETTINGS_PAGE_META.map((item) => item.id));
const ICON_PROPS = { size: 15.5, strokeWidth: 1.85 } as const;

function renderBuiltinPageIcon(id: BuiltinSettingsPageMeta["id"]): ReactNode {
  switch (id) {
    case "general":
      return <SlidersHorizontal {...ICON_PROPS} />;
    case "appearance":
      return <Palette {...ICON_PROPS} />;
    case "shortcuts":
      return <Keyboard {...ICON_PROPS} />;
    case "notifications":
      return <Bell {...ICON_PROPS} />;
    case "advanced":
      return <Settings2 {...ICON_PROPS} />;
    case "providers":
      return <Cpu {...ICON_PROPS} />;
    case "plugins":
      return <Boxes {...ICON_PROPS} />;
    case "slots":
      return <Layers {...ICON_PROPS} />;
  }
}

/** Normalize legacy/bridge settings page identifiers (e.g. `"plugin:slots"` -> `"slots"`). */
export function normalizeSettingsPageKey(rawPage: string | undefined): string {
  const trimmed = rawPage?.trim() ?? "";
  if (trimmed === "") return "general";
  if (trimmed === "slots" || trimmed === "plugin:slots") return "slots";
  if (BUILTIN_PAGE_ID_SET.has(trimmed)) return trimmed;
  return trimmed;
}

function pluginSettingsPageId(page: string): string | undefined {
  return page.startsWith("plugin:") ? page.slice("plugin:".length) : undefined;
}

type ModalHostProps = SlotComponentProps<CoreShellModalProps, "root">;
type ShellCompProps = SlotComponentProps<SettingsShellSlotProps, "root">;

export function CoreSettingsModalHost({ cwd, sessionFile, ctx, renderSlot }: ModalHostProps): ReactNode {
  const ambientCtx = useClientContext(ctx);
  const resolvedCtx = ctx ?? ambientCtx;
  const navigationState = useNavigationState(resolvedCtx);
  const sessionState = useSessionState(resolvedCtx);
  const workspaceState = useWorkspaceState(resolvedCtx);
  const navigationService = useFrontendService("navigationService", resolvedCtx);

  const handleClose = useCallback((): void => {
    navigationService?.closeSettings();
  }, [navigationService]);

  const handleSelectPage = useCallback(
    (nextPage: string): void => {
      navigationService?.openSettings(nextPage);
    },
    [navigationService],
  );

  if (navigationState?.settingsOpen !== true) return null;

  return renderSlot("settings.shell", {
    open: true,
    page: normalizeSettingsPageKey(navigationState.settingsPage),
    cwd: cwd ?? workspaceState?.cwd ?? sessionState?.cwd ?? "",
    sessionFile: sessionFile ?? sessionState?.sessionFile ?? null,
    onClose: handleClose,
    onSelectPage: handleSelectPage,
  });
}

export function CoreSettingsShell({
  open = true,
  page,
  cwd = "",
  sessionFile = null,
  onClose,
  onSelectPage,
  ctx,
  renderSlot,
}: ShellCompProps): ReactNode {
  const ambientCtx = useClientContext(ctx);
  const resolvedCtx = ctx ?? ambientCtx;
  const navigationService = useFrontendService("navigationService", resolvedCtx);
  const themeService = useFrontendService("themeService", resolvedCtx);
  const themeState = useThemeState(resolvedCtx);
  const registry = useMemo(() => resolveSlotRegistry(resolvedCtx), [resolvedCtx]);
  const registryVersion = useSyncExternalStore(registry.subscribe, registry.getVersion, registry.getVersion);

  const [localDisplayMode, setLocalDisplayMode] = useState<"modal" | "page">("page");
  const pageScrollRef = useRef<HTMLDivElement>(null);
  const displayMode: "modal" | "page" = themeState?.settingsDisplayMode ?? localDisplayMode;
  const toggleDisplayMode = useCallback((): void => {
    const next: "modal" | "page" = displayMode === "page" ? "modal" : "page";
    setLocalDisplayMode(next);
    void themeService?.setSettingsDisplayMode(next);
  }, [displayMode, themeService]);
  const [uncontrolledPage, setUncontrolledPage] = useState<string>(() => normalizeSettingsPageKey(page));

  const requestedPage = onSelectPage !== undefined
    ? normalizeSettingsPageKey(page)
    : normalizeSettingsPageKey(uncontrolledPage);

  useEffect(() => {
    if (pageScrollRef.current !== null) {
      pageScrollRef.current.scrollTop = 0;
    }
  }, [requestedPage]);

  const panelId = useId();
  const [destination, setDestination] = useState<{ page: string; field: string }>();
  useEffect(() => {
    if (!destination || !open) return;
    const panel = pageScrollRef.current;
    if (!panel) return;
    let resize: ResizeObserver | undefined;
    const reveal = () => {
      const page = panel.querySelector<HTMLElement>("[data-active-settings-page]");
      if (page?.dataset.activeSettingsPage !== destination.page) return false;
      const control = Array.from(page.querySelectorAll<HTMLElement>("[data-settings-field]"))
        .find(element => element.dataset.settingsField === destination.field);
      if (!control) return false;
      if (destination.page === "bot:channels" && destination.field === "channel-feishu"
        && control instanceof HTMLButtonElement && control.hasAttribute("data-channel-editor")) {
        if (control.disabled) return false;
        control.click();
        return true;
      }
      // Search jumps to the actual input even when the owner starts folded.
      let folded = control.closest("details:not([open])");
      while (folded instanceof HTMLDetailsElement) {
        folded.open = true;
        folded = folded.parentElement?.closest("details:not([open])") ?? null;
      }
      control.scrollIntoView({ block: "center" });
      control.focus({ preventScroll: true });
      // Lazy settings can appear above an extension after its heading has received focus.
      if (typeof ResizeObserver !== "undefined") {
        resize = new ResizeObserver(() => {
          if (document.activeElement === control) control.scrollIntoView({ block: "center" });
        });
        resize.observe(page);
      }
      return true;
    };
    let observer: MutationObserver | undefined;
    if (!reveal() && typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(() => { if (reveal()) observer?.disconnect(); });
      observer.observe(panel, { childList: true, subtree: true });
    }
    const cancel = () => {
      observer?.disconnect();
      resize?.disconnect();
      panel.removeEventListener("wheel", cancel);
      panel.removeEventListener("pointerdown", cancel);
      panel.removeEventListener("keydown", cancel);
    };
    panel.addEventListener("wheel", cancel, { passive: true });
    panel.addEventListener("pointerdown", cancel);
    panel.addEventListener("keydown", cancel);
    const stop = window.setTimeout(cancel, 3000);
    return () => { cancel(); window.clearTimeout(stop); };
  }, [destination, open]);

  const [history, setHistory] = useState({ page: requestedPage, previous: "" });
  if (history.page !== requestedPage) {
    setHistory({ page: requestedPage, previous: history.page });
  }

  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const resuming = useRef(false);
  const confirmLeave = useCallback((resume: () => void): boolean => {
    if (!document.querySelector(`[data-settings-panel="${panelId}"] [data-settings-dirty="true"]`)) return false;
    setLeaving(current => current ?? resume);
    return true;
  }, [panelId, setLeaving]);
  useEffect(() => {
    if (open) return navigationService?.onBeforeSettingsLeave?.(resume => !resuming.current && confirmLeave(resume));
  }, [open, navigationService, confirmLeave]);
  const closeNow = useCallback((): void => {
    if (onClose !== undefined) {
      onClose();
      return;
    }
    navigationService?.closeSettings();
  }, [onClose, navigationService]);

  const closeSettings = useCallback(() => {
    if (!confirmLeave(closeNow)) closeNow();
  }, [closeNow, confirmLeave]);

  const selectNow = useCallback(
    (nextPage: string): void => {
      const normalized = normalizeSettingsPageKey(nextPage);
      if (onSelectPage !== undefined) onSelectPage(normalized);
      else setUncontrolledPage(normalized);
    },
    [onSelectPage],
  );

  useEffect(() => {
    if (!open || typeof window === "undefined") return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      if (typeof document !== "undefined" && document.querySelector("[data-escape-layer]") !== null) return;
      event.preventDefault();
      closeSettings();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, closeSettings]);

  const allBuiltinMeta = useMemo<SettingsNavEntry[]>(
    () => BUILTIN_SETTINGS_PAGE_META.map((meta) => ({ ...meta, icon: renderBuiltinPageIcon(meta.id) })),
    [],
  );

  // Slot diagnostics stay off the main rail but are searchable.
  // "slots" remains a built-in keyed page reachable from 插件 -> 管理槽位接管 & openSettingsPage("slots").
  const builtinNav = useMemo<SettingsNavEntry[]>(
    () => allBuiltinMeta.filter((meta) => meta.id !== "slots"),
    [allBuiltinMeta],
  );

  const extensionNav = useMemo<SettingsNavEntry[]>(() => {
    void registryVersion;
    return contributedSettings(registry.getEntries("settings.pages"));
  }, [registry, registryVersion]);

  const { entries: featureNav, loading: indexing } = useFeaturePages(resolvedCtx, cwd, extensionNav, open);
  const [results, setResults] = useState<HTMLDivElement | null>(null);
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const renderActions = useCallback((children: ReactNode) => toolbar && createPortal(children, toolbar), [toolbar]);
  if (!open) return null;

  const strippedRequested = pluginSettingsPageId(requestedPage);
  const allNavItems = [...allBuiltinMeta, ...featureNav];
  // A shortcut belongs to the installed plugin even if a project or user copy replaces the built-in.
  const activeOwner = requestedPage.match(/^plugin:feature:active:(.+)$/)?.[1];
  const activeMeta =
    (activeOwner ? allNavItems.find(item => item.contributedBy === activeOwner) : undefined) ??
    allNavItems.find((item) => item.id === requestedPage) ??
    (strippedRequested !== undefined
      ? allNavItems.find((item) => item.id === strippedRequested)
      : allNavItems.find((item) => item.id === `plugin:${requestedPage}`)) ??
    (isFeaturePage(requestedPage) ? { id: requestedPage, heading: "功能设置", subtitle: "", wide: false, contributedBy: activeOwner } : allBuiltinMeta[0]);
  const shownPage = activeMeta?.id ?? "general";
  const isWideGrid = shownPage === "plugins" || (activeMeta?.wide === true && shownPage !== "providers");
  const isPage = displayMode === "page";
  const { top, bots, advanced } = buildSettingsGroups(allNavItems);
  const primary = top.find(item => item.id === shownPage);
  const inBot = bots.some(item => item.id === shownPage);
  const fromPlugins = history.previous === "plugins" && shownPage !== "plugins";
  const jump = (id: string) => {
    const go = () => { setDestination(undefined); selectNow(id); };
    if (!confirmLeave(go)) go();
  };

  const summaries: Record<string, string> = {
    "分身": "为不同的工作保存独立的模型、偏好和可用工具。",
    "自动化": "按时间自动执行任务。运行时请保持电脑和千机开启。",
    "消息渠道": "连接聊天工具和邮箱，设置消息的接收与发送方式。",
    "技能": "把常用的工作步骤保存成技能，在对话里输入 / 即可使用。",
    "MCP 服务": "连接外部工具，让千机能查文档、读项目资料或操作其他应用。",
  };
  const grouped = ["web-preview", "code-review", "side-chat", "smart-rewind"].includes(activeMeta?.contributedBy ?? "");
  const summary = primary ? summaries[primary.heading] : grouped ? undefined : activeMeta?.subtitle;

  return (
    <div
      className={`settings-backdrop ${isPage ? "is-page" : "is-modal"}`}
      data-testid="core-settings-backdrop"
      onMouseDown={(event) => {
        if (!isPage && event.target === event.currentTarget) closeSettings();
      }}
    >
      <div
        className={`settings-center ${isPage ? "is-page" : "is-modal"}`}
        data-testid="core-settings-shell"
        data-settings-mode={displayMode}
        role={isPage ? "region" : "dialog"}
        aria-modal={isPage ? undefined : "true"}
        aria-label="设置"
      >
        <CoreSettingsNav
          isPage={isPage}
          toggleMode={toggleDisplayMode}
          shownPage={fromPlugins && !primary ? "plugins" : shownPage}
          shortcutLabel={themeState?.shortcutSettings ?? "Ctrl+,"}
          builtinNav={builtinNav}
          extensionNav={featureNav}
          results={results}
          indexing={indexing}
          searchOnly={allBuiltinMeta.filter(item => item.id === "slots")}
          onSelectPage={(next, field) => {
            const go = () => {
              setHistory({ page: next, previous: "" });
              setDestination(field ? { page: next, field } : undefined);
              if (next !== shownPage) selectNow(next);
            };
            if (next === shownPage || !confirmLeave(go)) go();
          }}
          onClose={closeSettings}
        />

        {leaving && (
          <Dialog open containFocus title="还有未保存的更改" onOpenChange={() => setLeaving(null)}
            footer={<>
              <Button onClick={() => setLeaving(null)}>继续编辑</Button>
              <Button variant="danger" onClick={() => {
                setLeaving(null);
                // Navigation also observes the guard for title bar actions and global shortcuts.
                resuming.current = true;
                try { leaving(); } finally { resuming.current = false; }
              }}>放弃更改</Button>
            </>}>
            离开此页会丢失尚未保存的内容。
          </Dialog>
        )}
        <main className="settings-content" data-preference={shownPage} data-detail={!primary || fromPlugins || undefined}>
          <div className="qj-settings-find" ref={setResults} />
          <header className="settings-stage-header">
            <div className={`settings-stage-header-inner ${isWideGrid ? "is-wide" : ""}`}>
              <div className="settings-header-titles">
                {(!primary || fromPlugins) && (
                  <button type="button" className="qj-settings-up"
                    onClick={() => jump(fromPlugins ? "plugins" : inBot ? "bot:general" : "advanced")}>
                    <ArrowLeft size={14} />{fromPlugins ? "已安装插件" : inBot ? "分身" : "高级功能"}
                  </button>
                )}
                <h1>{primary?.heading ?? activeMeta?.heading ?? "设置"}</h1>
                {summary && (
                  <p className="settings-header-sub">{summary}</p>
                )}
              </div>
              <div className="settings-header-actions">
                {shownPage === "bot:channels" && bots.some(item => item.id === "bot:connectors") && (
                  <button type="button" className="secondary-button" data-settings-destination="bot:connectors"
                    onClick={() => jump("bot:connectors")}>管理连接器</button>
                )}
                <div className="qj-page-tools" ref={setToolbar} />
                {!isPage && (
                  <button
                    type="button"
                    className="settings-close-circle"
                    data-testid="core-settings-close"
                    onClick={closeSettings}
                    title="返回工作区 (Esc)"
                    aria-label="返回工作区"
                  >
                    <X size={15} strokeWidth={2} />
                  </button>
                )}
              </div>
            </div>
          </header>

          <div ref={pageScrollRef} data-settings-panel={panelId} className="settings-page-scroll">
            <div className={`settings-page ${isWideGrid ? "is-wide" : ""}`} data-active-settings-page={shownPage}>
              <SettingsDirectoryContext.Provider value={{ sections: advanced, open: jump, toolbar }}>
                {renderSlot("settings.pages", { cwd, sessionFile, page: shownPage, closeSettings, renderActions }, { key: shownPage })}
              </SettingsDirectoryContext.Provider>
              {shownPage === "bot:general" && bots.length > 0 &&
                <SettingsLinks sections={[{ name: "更多分身设置", entries: bots }]} open={jump} />}

              {renderSlot("settings.sections", { cwd, sessionFile, page: shownPage, closeSettings })}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
