import type { Context } from "@deepseek-ai/cordis";
import { localPathKey } from "@qianji/protocol";
import { HARNESS_SESSION_PREFIX, isHarnessSessionFile } from "../../lib/harnessRuntime";
import { useAppStore } from "../../store";
import type { AttachmentPayload } from "../../types";
import type { KeptDraft } from "./keptDraft";

export const DRAFT_COMPOSER_KEY = "__draft__";
const HOME_PREFIX = DRAFT_COMPOSER_KEY + ":";

export interface ComposerSessionBucket {
  kept?: KeptDraft;
  pendingAttachmentReads?: number;
  sending?: boolean;
  draft: string;
  prefill: string | null;
  attachments: AttachmentPayload[];
}

function workspaceKey(cwd: string): string {
  const path = localPathKey(cwd);
  return path ? HOME_PREFIX + path : DRAFT_COMPOSER_KEY;
}

// connect() enables the composer with the session file before syncSession()
// returns its id. Both names must point to one bucket throughout that gap.
function sessionKeyOf(file: string): string {
  return isHarnessSessionFile(file) ? file.slice(HARNESS_SESSION_PREFIX.length) || file : file;
}

function isHome(key: string): boolean {
  return key === DRAFT_COMPOSER_KEY || key.startsWith(HOME_PREFIX);
}

/** Preserve the public slot key, including the file alias while opening history. */
export function publicComposerKey(key: string): string {
  if (isHome(key)) return DRAFT_COMPOSER_KEY;
  const { sessionId, sessionFile } = useAppStore.getState();
  if (!sessionId && sessionFile && sessionKeyOf(sessionFile) === key) return sessionFile;
  return key;
}

export class ComposerDraftTargets {
  // Standalone composers can outlive their preview runtime, e.g. when a
  // history entry is removed while a settings panel covers the composer.
  private previewCwd = useAppStore.getState().cwd;

  constructor(private readonly ctx: Context) {}

  private homeKey(): string {
    // A project selected in the picker is authoritative even before connect() starts.
    const workspace = this.ctx.get("workspaceService")?.getSnapshot();
    return workspaceKey(workspace ? workspace.draftWorkspace || workspace.cwd : this.previewCwd);
  }

  resolve(sessionKey?: string): { key: string; isActive: boolean } {
    const { sessionId, sessionFile } = useAppStore.getState();
    const active = sessionId?.trim() || sessionKeyOf(sessionFile?.trim() ?? "") || this.homeKey();
    const requested = sessionKey?.trim();
    if (!requested || requested === "active" || requested === sessionFile?.trim()) {
      return { key: active, isActive: true };
    }
    const key = requested === DRAFT_COMPOSER_KEY ? this.homeKey() : sessionKeyOf(requested);
    return { key, isActive: key === active };
  }

  subscribe(update: (key: string, changed: boolean, moveFrom?: string) => void): () => void {
    let previous = useAppStore.getState();
    let priorKey = this.resolve().key;
    const notify = () => {
      const app = useAppStore.getState();
      if (app.cwd && !app.sessionFile) this.previewCwd = app.cwd;
      const key = this.resolve().key;
      const changed = key !== priorKey;
      const home = isHome(key);
      // A question typed before picking a first folder belongs in that folder.
      // A later switch between named projects must never take its attachments.
      const pickedFirstFolder = priorKey === DRAFT_COMPOSER_KEY && home && changed;
      const assignedSession = isHome(priorKey) && !home &&
        app.runtimeId !== null && app.runtimeId === previous.runtimeId &&
        // Opening history sets its file before replacing the Home preview runtime.
        app.connection !== "starting" && previous.sessionFile === null && app.sessionFile !== null &&
        (!app.cwd || priorKey === DRAFT_COMPOSER_KEY || priorKey === workspaceKey(app.cwd));
      const moveFrom = pickedFirstFolder || assignedSession ? priorKey : undefined;
      previous = app;
      priorKey = key;
      update(key, changed, moveFrom);
    };
    // Workspace and composer start in parallel. Bind on activation and let
    // the injected fiber own its subscription if either service is unloaded.
    this.ctx.inject(["workspaceService"], (inner) => {
      inner.workspaceService.subscribe(notify);
      notify();
    });
    return useAppStore.subscribe(notify);
  }
}
