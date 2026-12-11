/** Identity of the swarm workbench pane, apart from its view so that opening it does not load it. */
export const SWARM_WORKBENCH_PANE_ID = "swarm";

export interface SwarmWorkbenchOpener {
  setRightOpen(open: boolean): void;
  openPane(paneId: string): void;
  activateExtensionPane?(paneId: string): void;
  setInspectorOpen?(open: boolean): void;
}

export function openSwarmAuxPane(workbenchService: SwarmWorkbenchOpener | undefined): void {
  if (workbenchService === undefined) return;
  workbenchService.setRightOpen(true);
  if (typeof workbenchService.activateExtensionPane === "function") {
    workbenchService.activateExtensionPane(SWARM_WORKBENCH_PANE_ID);
    workbenchService.setInspectorOpen?.(false);
  } else {
    workbenchService.openPane(SWARM_WORKBENCH_PANE_ID);
  }
}
