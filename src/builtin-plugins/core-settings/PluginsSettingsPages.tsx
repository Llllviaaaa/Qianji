/**
 * Plugins settings page and the convenience `settings.sections` shortcut card
 * on `"plugins"` linking directly to `"slots"` via `openSettingsPage("slots")`.
 */
import { useCallback, useMemo, useSyncExternalStore, type ReactElement } from "react";
import { ArrowRight, Layers } from "lucide-react";
import {
  openSettingsPage,
  useClientContext, useFrontendService,
  useNavigationState, useSlotOverrides,
  useWorkspaceState
} from "@qianji/client";
import {
  type SettingsPageSlotProps,
  type SettingsSectionSlotProps,
  type SlotComponentProps,
} from "@qianji/client-slots";
import { Badge, Button, Card } from "@qianji/client-primitives";
import { buildSlotOwnershipRows } from "./slotCatalogMetadata";
import { resolveSlotRegistry } from "./resolveSlotRegistry";

type PageCompProps = SlotComponentProps<SettingsPageSlotProps, "root">;
type SectionCompProps = SlotComponentProps<SettingsSectionSlotProps, "root">;

export function PluginsSettingsSlotPage({ ctx, cwd, closeSettings, renderFactory }: PageCompProps): ReactElement {
  const workspaceState = useWorkspaceState(ctx);
  const navigationState = useNavigationState(ctx);
  const rawNavPage = navigationState?.settingsPage;
  const initialExpandPluginId =
    rawNavPage === "mcp" ? "mcp" : rawNavPage === "skills" ? "prompt-context" : undefined;

  return (
    <>
      {renderFactory("host.settings.plugins", {
        cwd: workspaceState?.cwd || cwd || "",
        onClose: closeSettings,
        ...(initialExpandPluginId === undefined ? {} : { initialExpandPluginId }),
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
    <section className="settings-layered-section settings-plugin-section" data-testid="plugins-slots-shortcut-section">
      <h2>核心槽位与接管</h2>
      <Card variant="default" padding="md">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "6px", flex: "1 1 280px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <Layers size={15} style={{ color: "var(--qj-brand-primary)" }} />
              <strong style={{ fontSize: "13.5px", color: "var(--qj-text-primary)" }}>
                核心界面槽位归属与冲突治理
              </strong>
            </div>
            <p style={{ margin: 0, fontSize: "12.5px", color: "var(--qj-text-secondary)", lineHeight: 1.45 }}>
              查看全量核心槽位当前接管插件、排查渲染异常退让记录，或手动锁定胜出插件并一键恢复内置默认。
            </p>
            <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
              <Badge variant="neutral">槽位 {summary.total}</Badge>
              <Badge variant={summary.external > 0 ? "brand" : "neutral"}>外部接管 {summary.external}</Badge>
              <Badge variant={summary.overrides > 0 ? "brand" : "neutral"}>手动锁定 {summary.overrides}</Badge>
              {summary.abdicated > 0 && <Badge variant="danger">异常退让 {summary.abdicated}</Badge>}
            </div>
          </div>

          <Button
            type="button"
            size="md"
            variant="primary"
            data-testid="plugins-open-slots-btn"
            onClick={handleOpenSlots}
          >
            <span>管理槽位接管</span>
            <ArrowRight size={14} />
          </Button>
        </div>
      </Card>
    </section>
  );
}
