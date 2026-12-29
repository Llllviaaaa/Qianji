/**
 * Plugins settings page and the convenience `settings.sections` shortcut card
 * on `"plugins"` linking directly to `"slots"` via `openSettingsPage("slots")`.
 */
import { useCallback, useMemo, useSyncExternalStore, type ReactElement } from "react";
import { ArrowRight } from "lucide-react";
import {
  openSettingsPage,
  useClientContext, useFrontendService,
  useSlotOverrides,
  useWorkspaceState
} from "@qianji/client";
import {
  type SettingsPageSlotProps,
  type SettingsSectionSlotProps,
  type SlotComponentProps,
} from "@qianji/client-slots";
import { Button } from "@qianji/client-primitives";
import { buildSlotOwnershipRows } from "./slotCatalogMetadata";
import { resolveSlotRegistry } from "./resolveSlotRegistry";

type PageCompProps = SlotComponentProps<SettingsPageSlotProps, "root">;
type SectionCompProps = SlotComponentProps<SettingsSectionSlotProps, "root">;

export function PluginsSettingsSlotPage({ ctx, cwd, page, closeSettings, renderFactory }: PageCompProps): ReactElement {
  const workspaceState = useWorkspaceState(ctx);
  return (
    <>
      {renderFactory("host.settings.plugins", {
        cwd: workspaceState?.cwd || cwd || "",
        onClose: closeSettings,
        ...(page === "plugins" ? {} : { featurePage: page }),
      })}
    </>
  );
}

/** Convenience `settings.sections` card on `"plugins"` linking directly to `"slots"`. */
export function PluginsSlotsShortcutSection({ page, ctx }: SectionCompProps): ReactElement | null {
  const ambientCtx = useClientContext(ctx);
  const resolvedCtx = ctx ?? ambientCtx;
  const navigationService = useFrontendService("navigationService", resolvedCtx);
  const registry = useMemo(() => resolveSlotRegistry(resolvedCtx), [resolvedCtx]);

  const version = useSyncExternalStore(registry.subscribe, registry.getVersion, registry.getVersion);
  const overrides = useSlotOverrides(registry.overrides);

  const summary = useMemo(() => {
    void version;
    const rows = buildSlotOwnershipRows(registry, overrides);
    return {
      total: rows.length,
      external: rows.filter((r) => r.isExternallyOwned).length,
      abdicated: rows.filter((r) => r.hasAbdication).length,
      overrides: Object.keys(overrides).length,
    };
  }, [registry, version, overrides]);

  const handleOpenSlots = useCallback((): void => {
    const handledByBridge = openSettingsPage("slots");
    const currentNavPage = navigationService?.getSnapshot().settingsPage;
    if (!handledByBridge || currentNavPage !== "plugin:slots") {
      navigationService?.openSettings("slots");
    }
  }, [navigationService]);

  if (page !== "plugins") {
    return null;
  }

  return (
    <section className="qj-settings-shortcut" data-testid="plugins-slots-shortcut-section">
      <div>
        <strong>界面冲突与恢复</strong>
        <p>查看哪些插件接管了界面，遇到显示异常时可以恢复默认设置。</p>
        <small>
          {summary.total} 个槽位 · 外部接管 {summary.external} · 手动锁定 {summary.overrides}
          {summary.abdicated > 0 && <span role="alert"> · 异常退让 {summary.abdicated}</span>}
        </small>
      </div>
      <Button type="button" variant="secondary" data-testid="plugins-open-slots-btn" onClick={handleOpenSlots}>
        管理槽位接管 <ArrowRight size={14} />
      </Button>
    </section>
  );
}
