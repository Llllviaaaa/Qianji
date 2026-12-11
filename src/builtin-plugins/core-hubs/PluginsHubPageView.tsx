import {
  useFrontendService,
  useWorkspaceState,
} from "@qianji/client";
import type { HubPageSlotProps, SlotComponentProps } from "@qianji/client-slots";

export function PluginsHubPageView(props: SlotComponentProps<HubPageSlotProps, "root">) {
  const { ctx, renderFactory } = props;
  const navigationService = useFrontendService("navigationService", ctx);
  const workspaceSnap = useWorkspaceState(ctx);
  const cwd = props.cwd ?? workspaceSnap?.cwd ?? "";
  const handleClose = () => {
    if (props.onClose !== undefined) props.onClose();
    else navigationService?.setHubView(null);
  };

  return renderFactory("host.hub.plugins", { cwd, onReturnToChat: handleClose });
}
