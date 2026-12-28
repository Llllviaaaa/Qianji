/**
 * Built-in keyed settings page entries (`general`, `appearance`, `providers`)
 * for `core-settings` (ADR 0023 Phase 4). The pages themselves are host views.
 */
import type { ReactElement } from "react";
import { useNavigationState, useWorkspaceState } from "@qianji/client";
import type { SettingsPageSlotProps, SlotComponentProps } from "@qianji/client-slots";

type PageCompProps = SlotComponentProps<SettingsPageSlotProps, "root">;

export function GeneralSettingsSlotPage({ ctx, cwd, renderFactory }: PageCompProps): ReactElement {
  const workspaceState = useWorkspaceState(ctx);
  return <>{renderFactory("host.settings.general", { cwd: workspaceState?.cwd || cwd || "" })}</>;
}

export function AppearanceSettingsSlotPage({ renderFactory }: PageCompProps): ReactElement {
  return <>{renderFactory("host.settings.appearance", {})}</>;
}

export function ProvidersSettingsSlotPage({ ctx, closeSettings, renderFactory }: PageCompProps): ReactElement {
  const route = useNavigationState(ctx);
  const atHome = route?.shellMode === "agent" && route.activeRoute.kind === "home" && !route.activeBotHandoff;
  return <>{renderFactory("host.settings.providers", atHome ? { onClose: closeSettings } : {})}</>;
}
