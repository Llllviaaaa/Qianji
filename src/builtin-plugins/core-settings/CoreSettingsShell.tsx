/**
 * Settings modal host and default `settings.shell` implementation for `core-settings`
 * (`src/builtin-plugins/core-settings/CoreSettingsShell.tsx`).
 */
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
  Boxes,
  Cpu,
  Layers,
  Maximize2,
  Minimize2,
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
import { isFeaturePage } from "./featureCatalog";
import { useFeaturePages } from "./useFeaturePages";
import { resolveSlotRegistry } from "./resolveSlotRegistry";

export interface BuiltinSettingsPageMeta {
  readonly id: "general" | "appearance" | "providers" | "plugins" | "slots";
  readonly label: string;
  readonly heading: string;
  readonly subtitle: string;
  readonly wide: boolean;
}

export const BUILTIN_SETTINGS_PAGE_META: readonly BuiltinSettingsPageMeta[] = [
  { id: "general", label: "通用", heading: "通用", subtitle: "常规偏好、默认工作区、发送快捷键与运行行为", wide: false },
  { id: "appearance", label: "外观", heading: "外观", subtitle: "定制主题、界面显示比例、字体与消息阅读密度", wide: false },
  { id: "providers", label: "模型", heading: "模型与密钥", subtitle: "配置模型提供商、API 密钥、默认模型与思考强度", wide: false },
  { id: "plugins", label: "插件", heading: "扩展插件", subtitle: "安装、更新或停用插件。点击插件旁的「设置」可以调整它的使用方式。", wide: true },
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
    const reveal = () => {
      const page = panel.querySelector<HTMLElement>("[data-active-settings-page]");
      if (page?.dataset.activeSettingsPage !== destination.page) return false;
      const control = Array.from(page.querySelectorAll<HTMLElement>("[data-settings-field]"))
        .find(element => element.dataset.settingsField === destination.field);
      if (!control) return false;
      control.scrollIntoView({ block: "center" });
      control.focus({ preventScroll: true });
      return true;
    };
    if (reveal() || typeof MutationObserver === "undefined") return;
    // The settings form can still be waiting on a lazy import or its first plugin list.
    const observer = new MutationObserver(() => { if (reveal()) observer.disconnect(); });
    observer.observe(panel, { childList: true, subtree: true });
    const stop = window.setTimeout(() => observer.disconnect(), 3000);
    return () => { observer.disconnect(); window.clearTimeout(stop); };
  }, [destination, open]);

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
    const items: SettingsNavEntry[] = [];
    const knownIds = new Set<string>([...BUILTIN_PAGE_ID_SET, "plugin:slots"]);
    for (const entry of registry.getEntries("settings.pages")) {
      for (const rawKey of entry.keys ?? []) {
        const key = rawKey.trim();
        if (key === "" || key === "*" || knownIds.has(key)) continue;
        knownIds.add(key);
        const meta = entry.meta;
        const label = meta?.label ?? (key.startsWith("plugin:") ? key.slice("plugin:".length) : key);
        items.push({
          id: key,
          label,
          heading: meta?.heading ?? label,
          subtitle: meta?.subtitle ?? "",
          icon: meta?.icon ?? <Boxes {...ICON_PROPS} />,
          wide: meta?.wide === true,
          contributedBy: entry.pluginId,
          ...(meta?.group === undefined ? {} : { group: meta.group }),
        });
      }
    }
    return items;
  }, [registry, registryVersion]);

  const featureNav = useFeaturePages(resolvedCtx, cwd, extensionNav, open);
  if (!open) return null;

  const strippedRequested = pluginSettingsPageId(requestedPage);
  const allNavItems = [...allBuiltinMeta, ...featureNav, ...extensionNav];
  // A shortcut belongs to the installed plugin even if a project or user copy replaces the built-in.
  const activeOwner = requestedPage.match(/^plugin:feature:active:(.+)$/)?.[1];
  const activeMeta =
    (activeOwner ? allNavItems.find(item => item.contributedBy === activeOwner) : undefined) ??
    allNavItems.find((item) => item.id === requestedPage) ??
    (strippedRequested !== undefined
      ? allNavItems.find((item) => item.id === strippedRequested)
      : allNavItems.find((item) => item.id === `plugin:${requestedPage}`)) ??
    (isFeaturePage(requestedPage) ? { id: requestedPage, heading: "功能设置", subtitle: "", wide: false } : allBuiltinMeta[0]);
  const shownPage = activeMeta?.id ?? "general";
  const isWideGrid = activeMeta?.wide === true;
  const isPage = displayMode === "page";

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
          shownPage={shownPage}
          shortcutLabel={themeState?.shortcutSettings ?? "Ctrl+,"}
          builtinNav={builtinNav}
          extensionNav={[...featureNav, ...extensionNav]}
          searchOnly={allBuiltinMeta.filter(item => item.id === "slots")}
          onSelectPage={(next, field) => {
            const go = () => {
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
        <main className="settings-content">
          <header className="settings-stage-header">
            <div className={`settings-stage-header-inner ${isWideGrid ? "is-wide" : ""}`}>
              <div className="settings-header-titles">
                <h1>{activeMeta?.heading ?? "设置"}</h1>
                {activeMeta?.subtitle !== undefined && activeMeta.subtitle !== "" && (
                  <p className="settings-header-sub">{activeMeta.subtitle}</p>
                )}
              </div>
              <div className="settings-header-actions">
                <button
                  type="button"
                  className="settings-mode-toggle-btn"
                  onClick={toggleDisplayMode}
                  title={isPage ? "切换为居中弹窗展示" : "切换为独立页面展示"}
                  aria-label={isPage ? "切换为居中弹窗" : "切换为独立页面"}
                >
                  {isPage ? <Minimize2 size={13} strokeWidth={1.9} /> : <Maximize2 size={13} strokeWidth={1.9} />}
                  <span>{isPage ? "弹窗视图" : "页面视图"}</span>
                </button>
                {!isPage && (
                  <button
                    type="button"
                    className="settings-close-circle"
                    data-testid="core-settings-close"
                    onClick={closeSettings}
                    title="返回应用 (Esc)"
                    aria-label="返回应用"
                  >
                    <X size={15} strokeWidth={2} />
                  </button>
                )}
              </div>
            </div>
          </header>

          <div ref={pageScrollRef} data-settings-panel={panelId} className="settings-page-scroll">
            <div className={`settings-page ${isWideGrid ? "is-wide" : ""}`} data-active-settings-page={shownPage}>
              {renderSlot("settings.pages", { cwd, sessionFile, page: shownPage, closeSettings }, { key: shownPage })}

              {renderSlot("settings.sections", { cwd, sessionFile, page: shownPage, closeSettings })}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
