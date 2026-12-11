import {
  useFrontendService,
  useWorkspaceState,
} from "@qianji/client";
import type { HubPageSlotProps, SlotComponentProps } from "@qianji/client-slots";

export function ScheduledTasksHubPage(props: SlotComponentProps<HubPageSlotProps, "root">) {
  const { ctx, renderFactory } = props;
  const navigationService = useFrontendService("navigationService", ctx);
  const workspaceSnap = useWorkspaceState(ctx);

  return (
    <>
      {renderFactory("host.hub.scheduled", {
        cwd: props.cwd ?? workspaceSnap?.cwd ?? "",
        workspaces: workspaceSnap?.workspaceOptions ?? [],
        onOpenSession: (workspace: string, file: string) => {
          navigationService?.navigate({ kind: "session", cwd: workspace, file });
        },
        onError: (message: string) => {
          navigationService?.showToast(message, "error");
        },
      })}
    </>
  );
}
