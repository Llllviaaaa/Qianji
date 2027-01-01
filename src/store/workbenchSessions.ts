import { localPathKey } from "@qianji/protocol";
import { useWorkbenchLayoutStore, type WorkbenchLayoutState } from "./workbenchLayoutStore";
import { createSessionBuffers, useWorkbenchStore, type WorkbenchState } from "./workbenchStore";

interface ParkedWorkspace {
  resume: () => WorkbenchState;
  layout: WorkbenchLayoutState;
  width: number;
}

function keyOf(cwd: string, file: string | null): string {
  return file ? `session:${localPathKey(file)}` : `draft:${localPathKey(cwd)}`;
}

/** In-memory only. Do not persist file contents or preview URLs to browser storage. */
export class WorkbenchSessions {
  private readonly inactive = new Map<string, ParkedWorkspace>();
  private current: string;
  private readonly initialWidth: number;

  constructor(cwd: string, file: string | null, width: number) {
    this.current = keyOf(cwd, file);
    this.initialWidth = width;
  }

  switchTo(cwd: string, file: string | null, width: number, firstSend: boolean): number {
    const target = keyOf(cwd, file);
    if (target === this.current) return width;
    // Sending a new task assigns its first session file after the runtime has
    // connected. Keep editor callbacks, terminals and the current draft together.
    if (!this.inactive.has(target) && ((!file && this.current === keyOf("", null)) ||
      (firstSend && file && this.current === keyOf(cwd, null)))) {
      this.current = target;
      return width;
    }
    this.inactive.set(this.current, {
      resume: useWorkbenchStore.getState().parkFiles(),
      layout: useWorkbenchLayoutStore.getState(),
      width,
    });
    const saved = this.inactive.get(target);
    this.inactive.delete(target);
    this.current = target;

    // Restore the layout last. The legacy store also notifies its layout adapter.
    useWorkbenchStore.setState(saved?.resume() ?? {
      ...useWorkbenchStore.getInitialState(),
      ...createSessionBuffers(),
    }, true);
    useWorkbenchLayoutStore.setState(saved?.layout ?? useWorkbenchLayoutStore.getInitialState(), true);
    return saved?.width ?? this.initialWidth;
  }
}
