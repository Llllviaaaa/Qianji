/**
 * Frontend Cordis `workspaceService` (ADR 0023 Phase 2).
 *
 * Wraps active workspace directory, project options, detected editors, Git
 * snapshot/restore, workspace trust status, directory/file IO, and external
 * opener actions behind a typed Cordis service.
 */
import { Context, Service } from "@deepseek-ai/cordis";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { agent } from "../../lib/agent";
import { describeError } from "../../lib/errors";
import { harnessRuntimes } from "../../lib/harnessRuntime";
import { sameLocalPath } from "@qianji/protocol";
import { pluginClient } from "../../lib/pluginClient";
import { queryKeys } from "../../lib/queries";
import { queryClient } from "../../lib/queryClient";
import { preferredEditorFor } from "../../lib/workspaceEditors";
import { useAppStore } from "../../store";
import type {
  GitSnapshot,
  ProjectConfig,
  WorkspaceDirEntry,
  WorkspaceEditorInfo,
  WorkspaceFileContent,
} from "../../types";
import {
  ServiceEmitter,
  shallowEqualArray,
  shallowEqualObject,
  trackContextEffect,
} from "./shared";
import {
  dedupeWorkspaces,
  defaultTrustStatus,
  readStoredWorkspace,
  trustFromListResult,
  writeStoredWorkspace,
  type WorkspaceServiceSnapshot,
  type WorkspaceTrustStatus,
} from "./workspaceHelpers";
import { isTauriDesktop } from "../../lib/tauriRuntime";

export type { WorkspaceServiceSnapshot, WorkspaceTrustStatus };

declare module "@deepseek-ai/cordis" {
  interface Context {
    workspaceService: WorkspaceService;
  }
}

interface WorkspaceInternalState {
  draftWorkspace: string;
  projects: readonly ProjectConfig[];
  editors: readonly WorkspaceEditorInfo[];
  overrideGit: { cwd: string; snapshot: GitSnapshot | null } | null;
  trust: WorkspaceTrustStatus;
  trustCanonicalWorkspace: string;
  trustSeq: number;
  snapshot: WorkspaceServiceSnapshot;
  readonly emitter: ServiceEmitter;
}

export class WorkspaceService extends Service {
  static provide = "workspaceService";
  private readonly internal: WorkspaceInternalState;

  constructor(ctx: Context) {
    super(ctx, "workspaceService");
    const initialDraft = readStoredWorkspace();
    const initialCwd = useAppStore.getState().cwd || initialDraft;
    this.internal = {
      draftWorkspace: initialDraft,
      projects: [],
      editors: [],
      overrideGit: null,
      trust: defaultTrustStatus(initialCwd),
      trustCanonicalWorkspace: initialCwd,
      trustSeq: 0,
      snapshot: null as unknown as WorkspaceServiceSnapshot,
      emitter: new ServiceEmitter("workspaceService"),
    };
    this.internal.snapshot = this.computeSnapshot();

    const syncSnapshot = () => {
      this.publish();
    };

    const offStore = useAppStore.subscribe((next, prev) => {
      // Streaming updates change messages many times a second. Rebuild the project
      // list only on writes affecting the fields read by computeSnapshot().
      if (
        next.cwd === prev.cwd && next.sessions === prev.sessions && next.git === prev.git
        && next.connection === prev.connection && next.hostStatus === prev.hostStatus
      ) return;
      const storeCwd = next.cwd;
      if (
        storeCwd
        && !sameLocalPath(this.internal.trust.workspace, storeCwd)
        && !sameLocalPath(this.internal.trustCanonicalWorkspace, storeCwd)
      ) {
        this.internal.trust = defaultTrustStatus(storeCwd, this.internal.trust.trustedList);
        this.internal.trustCanonicalWorkspace = storeCwd;
      }
      syncSnapshot();
    });

    const offTrust = harnessRuntimes.onNotification(
      "workspace/trustChanged",
      (payload) => {
        if (!payload || typeof payload !== "object") return;
        const activeCwd = this.effectiveCwd();
        const trustedList = Array.isArray(payload.trustedList) ? payload.trustedList : this.internal.trust.trustedList;
        const matchesActive =
          activeCwd !== ""
          && (sameLocalPath(payload.workspace, activeCwd)
            || sameLocalPath(payload.workspace, this.internal.trustCanonicalWorkspace));
        if (matchesActive) {
          this.internal.trust = {
            ...this.internal.trust,
            workspace: activeCwd,
            trusted: payload.trusted === true,
            trustedList: [...trustedList],
          };
          this.internal.trustCanonicalWorkspace = payload.workspace;
        } else {
          this.internal.trust = defaultTrustStatus(activeCwd, trustedList);
          this.internal.trustCanonicalWorkspace = activeCwd;
        }
        syncSnapshot();
      },
      { eagerConnect: false },
    );

    const offPluginChanged = pluginClient.onChanged(() => {
      void this.refreshTrust().catch(() => undefined);
    });

    ctx.effect(() => () => {
      offStore();
      offTrust();
      offPluginChanged();
      this.internal.emitter.clear();
    });
  }

  private effectiveCwd(): string {
    const appCwd = useAppStore.getState().cwd;
    return appCwd || this.internal.draftWorkspace;
  }

  private computeSnapshot(): WorkspaceServiceSnapshot {
    const app = useAppStore.getState();
    const cwd = app.cwd || this.internal.draftWorkspace;
    const options = dedupeWorkspaces([
      this.internal.draftWorkspace,
      app.cwd,
      ...this.internal.projects.filter((project) => !project.hidden).map((project) => project.path),
      ...app.sessions.map((session) => session.cwd),
    ]);
    const git = app.git
      ?? (this.internal.overrideGit !== null && sameLocalPath(this.internal.overrideGit.cwd, cwd)
        ? this.internal.overrideGit.snapshot
        : null);
    const trustMatchesCwd =
      sameLocalPath(this.internal.trust.workspace, cwd)
      || sameLocalPath(this.internal.trustCanonicalWorkspace, cwd);
    const trust = trustMatchesCwd
      ? this.internal.trust
      : defaultTrustStatus(cwd, this.internal.trust.trustedList);

    return {
      cwd,
      draftWorkspace: this.internal.draftWorkspace,
      workspaceOptions: options,
      projects: this.internal.projects,
      editors: this.internal.editors,
      git,
      trust,
      connected: app.connection === "running",
      hostConnected: app.hostStatus === "connected",
    };
  }

  private publish(): void {
    const next = this.computeSnapshot();
    const prev = this.internal.snapshot;
    const unchanged =
      prev.cwd === next.cwd
      && prev.draftWorkspace === next.draftWorkspace
      && prev.git === next.git
      && prev.connected === next.connected
      && prev.hostConnected === next.hostConnected
      && prev.projects === next.projects
      && prev.editors === next.editors
      && shallowEqualArray(prev.workspaceOptions, next.workspaceOptions)
      && shallowEqualObject(prev.trust, next.trust);
    if (!unchanged) {
      this.internal.snapshot = next;
      this.internal.emitter.emit();
    }
  }

  getSnapshot(): WorkspaceServiceSnapshot {
    return this.internal.snapshot;
  }

  subscribe(listener: () => void): () => void {
    const rawUnsub = this.internal.emitter.add(listener);
    return trackContextEffect(this.ctx, rawUnsub);
  }

  setWorkspaceEditors(editors: readonly WorkspaceEditorInfo[]): void {
    if (shallowEqualArray(this.internal.editors, editors)) return;
    this.internal.editors = [...editors];
    this.publish();
  }

  async refreshEditors(): Promise<readonly WorkspaceEditorInfo[]> {
    if (!isTauriDesktop()) return this.internal.editors;
    try {
      const list = await queryClient.fetchQuery({
        queryKey: queryKeys.workspaceEditors(),
        queryFn: () => agent.listWorkspaceEditors(),
        staleTime: Infinity,
      });
      this.setWorkspaceEditors(list);
    } catch {
      // Keep last known editors list when backend is unavailable.
    }
    return this.internal.editors;
  }

  syncDraftWorkspace(workspace: string): void {
    const trimmed = workspace.trim();
    if (trimmed === this.internal.draftWorkspace) return;
    this.internal.draftWorkspace = trimmed;
    if (trimmed !== "") {
      writeStoredWorkspace(trimmed);
    }
    this.publish();
  }

  clearDraftWorkspace(): void {
    if (this.internal.draftWorkspace === "") return;
    this.internal.draftWorkspace = "";
    this.publish();
  }

  selectWorkspace(workspace: string): void {
    const trimmed = workspace.trim();
    if (trimmed === "") return;
    this.internal.draftWorkspace = trimmed;
    writeStoredWorkspace(trimmed);
    if (
      !sameLocalPath(this.internal.trust.workspace, trimmed)
      && !sameLocalPath(this.internal.trustCanonicalWorkspace, trimmed)
    ) {
      this.internal.trust = defaultTrustStatus(trimmed, this.internal.trust.trustedList);
      this.internal.trustCanonicalWorkspace = trimmed;
    }
    this.publish();
    if (isTauriDesktop()) {
      void agent
        .registerProject(trimmed)
        .then(() => this.refreshProjects())
        .catch(() => undefined);
    }
  }

  async pickFolder(options?: { select?: boolean }): Promise<string | null> {
    if (!isTauriDesktop()) return null;
    const selected = await openDialog({ directory: true, multiple: false, title: options?.select === false ? "选择目录" : "打开工作区" });
    if (typeof selected !== "string" || selected.trim() === "") return null;
    if (options?.select !== false) this.selectWorkspace(selected);
    return selected;
  }

  async refreshProjects(): Promise<readonly ProjectConfig[]> {
    if (!isTauriDesktop()) return this.internal.projects;
    try {
      const projects = await agent.listProjects();
      // Preserve hidden projects in the catalog so Sidebar can filter out sessions of removed projects.
      this.internal.projects = [...projects];
      this.publish();
    } catch {
      // Keep last known project list when backend is unavailable.
    }
    return this.internal.projects;
  }

  async refreshTrust(workspace?: string): Promise<WorkspaceTrustStatus> {
    const target = (workspace ?? this.effectiveCwd()).trim();
    const seq = ++this.internal.trustSeq;
    const result = await pluginClient.trustList(target || undefined);
    const resolved = trustFromListResult(target, result);
    if (seq === this.internal.trustSeq) {
      this.internal.trust = resolved.status;
      this.internal.trustCanonicalWorkspace = resolved.canonicalWorkspace;
      this.publish();
    }
    return this.internal.trust;
  }

  async setWorkspaceTrust(workspace: string, trusted: boolean): Promise<WorkspaceTrustStatus> {
    const target = workspace.trim();
    const seq = ++this.internal.trustSeq;
    const result = await pluginClient.setTrust({ workspace: target, trusted });
    const resolved = trustFromListResult(target, result);
    if (seq === this.internal.trustSeq) {
      this.internal.trust = resolved.status;
      this.internal.trustCanonicalWorkspace = resolved.canonicalWorkspace;
      this.publish();
    }
    return this.internal.trust;
  }

  async refreshGit(cwd?: string): Promise<GitSnapshot | null> {
    const app = useAppStore.getState();
    const target = (cwd ?? this.effectiveCwd()).trim();
    if (target === "") return null;
    if (app.cwd !== "" && sameLocalPath(app.cwd, target)) {
      await app.refreshGit();
      this.publish();
      return useAppStore.getState().git;
    }
    const snapshot = await agent.gitSnapshot(target);
    this.internal.overrideGit = { cwd: target, snapshot };
    this.publish();
    return snapshot;
  }

  async restoreGitFiles(paths: string[], cwd?: string): Promise<void> {
    const target = (cwd ?? this.effectiveCwd()).trim();
    if (target === "" || paths.length === 0) return;
    await agent.gitRestoreFiles(target, paths);
    await this.refreshGit(target);
  }

  async listDir(path?: string, cwd?: string): Promise<WorkspaceDirEntry[]> {
    const target = (cwd ?? this.effectiveCwd()).trim();
    if (target === "") return [];
    return agent.listWorkspaceDir(target, path);
  }

  async readFile(path: string, cwd?: string): Promise<WorkspaceFileContent> {
    const target = (cwd ?? this.effectiveCwd()).trim();
    return agent.readWorkspaceFile(target, path);
  }

  async writeFile(path: string, content: string, cwd?: string): Promise<void> {
    const target = (cwd ?? this.effectiveCwd()).trim();
    await agent.writeWorkspaceFile(target, path, content);
  }

  async openExternal(target: string): Promise<void> {
    const trimmed = target.trim();
    if (trimmed === "") return;
    const isUrl = /^(?:https?:\/\/|mailto:)/i.test(trimmed);
    if (isUrl) {
      if (isTauriDesktop()) {
        await openUrl(trimmed);
      } else if (typeof window !== "undefined" && typeof window.open === "function") {
        window.open(trimmed, "_blank", "noopener,noreferrer");
      }
      return;
    }
    await agent.openFileInDefaultApp(trimmed);
  }

  async openInFileManager(path?: string, options?: { reveal?: boolean }): Promise<void> {
    const target = (path ?? this.effectiveCwd()).trim();
    if (target === "") return;
    if (options?.reveal === true) {
      await agent.revealPathInFileManager(target);
      return;
    }
    await agent.openWorkspaceInFileManager(target);
  }

  /** Open `cwd` (or active workspace) in the preferred configured IDE, falling back to OS file manager. */
  async openWorkspaceInPreferredEditor(cwd?: string): Promise<void> {
    const target = (cwd ?? this.effectiveCwd()).trim();
    if (target === "") return;
    const editors = this.internal.editors.length > 0
      ? this.internal.editors
      : await this.refreshEditors();
    const defaultOpener = useAppStore.getState().settings?.defaultFileOpener;
    const editor = preferredEditorFor([...editors], defaultOpener);
    try {
      if (editor !== null) {
        await agent.openFileInEditor(target, editor.id, { workspace: target });
      } else {
        await agent.openWorkspaceInFileManager(target);
      }
    } catch (error) {
      useAppStore.getState().showToast(`打开工作区失败：${describeError(error)}`, "error");
    }
  }

  async stageGitFiles(paths: string[], cwd?: string): Promise<void> {
    const target = (cwd ?? this.effectiveCwd()).trim();
    if (target === "" || paths.length === 0) return;
    await agent.gitStageFiles(target, paths);
    await this.refreshGit(target);
  }

  async unstageGitFiles(paths: string[], cwd?: string): Promise<void> {
    const target = (cwd ?? this.effectiveCwd()).trim();
    if (target === "" || paths.length === 0) return;
    await agent.gitUnstageFiles(target, paths);
    await this.refreshGit(target);
  }

  async createWorktree(cwd?: string, branch?: string, options?: { select?: boolean }): Promise<string> {
    const target = (cwd ?? this.effectiveCwd()).trim();
    const created = await agent.createWorktree(target, branch);
    if (options?.select !== false) this.selectWorkspace(created.path);
    return created.path;
  }

  async quickChatDir(): Promise<string> {
    return agent.quickChatDir();
  }

  async saveProject(project: ProjectConfig): Promise<void> {
    await agent.saveProject(project);
    await this.refreshProjects();
  }

  async removeLocalProject(path: string): Promise<void> {
    await agent.removeLocalProject(path);
    await this.refreshProjects();
  }
}
