/**
 * Frontend Cordis `composerService` (ADR 0023 Phase 2).
 *
 * Manages per-session/draft composer state (draft text, prefill, attachments,
 * steering/follow-up queues, slash commands) plus Cordis-tracked registries for
 * slash interceptors and rewind handlers.
 */
import { ComposerDraftTargets, publicComposerKey, type ComposerSessionBucket } from "./composerDraft";
import { loadDraft, saveDraft } from "./draftStorage";
import { Context, Service } from "@deepseek-ai/cordis";
import { mergeAttachments } from "../../lib/attachments";
import { readComposerAttachments, type AttachmentSource } from "./composerAttachments";
import {
  clientContributions,
  ClientContributionRegistry,
  type ClientRewindHandlerContribution,
  type ClientSlashInterceptorContribution,
  type WorkbenchSlotContext,
} from "../../lib/clientContributions";
import { resolveContextPluginId } from "../../lib/clientPluginRuntime";
import {
  rewindController,
  type PerformedRewindResult,
  type RewindMode,
  type RewindTargetSummary,
  type RewindTurnSummary,
} from "../../lib/rewindController";
import { useAppStore } from "../../store";
import type {
  AttachmentPayload,
  ManagedQueuedMessage,
  SlashCommand,
  UiMessage,
} from "../../types";
import { registerContextEffect, ServiceEmitter, shallowEqualObject, trackContextEffect } from "./shared";

declare module "@deepseek-ai/cordis" {
  interface Context {
    composerService: ComposerService;
  }
}

export { DRAFT_COMPOSER_KEY, type ComposerSessionBucket } from "./composerDraft";

export interface ComposerSnapshot {
  readonly pendingAttachmentReads: number;
  readonly sending: boolean;
  readonly sessionKey: string;
  readonly draft: string;
  readonly prefill: string | null;
  readonly attachments: readonly AttachmentPayload[];
  readonly managedFollowUpQueue: readonly ManagedQueuedMessage[];
  readonly steeringQueue: readonly unknown[];
  readonly followUpQueue: readonly unknown[];
  readonly commands: readonly SlashCommand[];
  readonly slashInterceptors: readonly ClientSlashInterceptorContribution[];
  readonly rewindHandlers: readonly ClientRewindHandlerContribution[];
}

export interface ComposerServiceOptions {
  registry?: ClientContributionRegistry;
}

const EMPTY_ATTACHMENTS: readonly AttachmentPayload[] = [];
const EMPTY_QUEUE: readonly ManagedQueuedMessage[] = [];
const EMPTY_UNKNOWN_QUEUE: readonly unknown[] = [];

// Text may be cleared and typed again verbatim before a send is acknowledged.
interface DraftBucket extends ComposerSessionBucket {
  textRevision?: number;
}

interface ComposerInternalState {
  readonly registry: ClientContributionRegistry;
  readonly buckets: Map<string, DraftBucket>;
  readonly snapshotCache: Map<string, ComposerSnapshot>;
  readonly focusListeners: Set<(sessionKey: string) => boolean | void>;
  readonly emitter: ServiceEmitter;
}

export class ComposerService extends Service {
  static provide = "composerService";
  private readonly internal: ComposerInternalState;
  private readonly targets: ComposerDraftTargets;
  private storageWarning = false;
  private lastPrefill: string | null = null;
  private readonly loadedKeys = new Set<string>();
  private readonly storedDraftFlags = new Map<string, boolean>();

  constructor(ctx: Context, options?: ComposerServiceOptions) {
    super(ctx, "composerService");
    const registry = options?.registry ?? clientContributions;
    this.internal = {
      registry,
      buckets: new Map(),
      snapshotCache: new Map(),
      focusListeners: new Set(),
      emitter: new ServiceEmitter("composerService"),
    };

    this.targets = new ComposerDraftTargets(ctx);
    const initialKey = this.targets.resolve().key;
    this.syncPrefill(initialKey, false);
    this.internal.snapshotCache.set(initialKey, this.computeSnapshot(initialKey));

    const offStore = this.targets.subscribe((key, changed, moveFrom) => {
      if (moveFrom !== undefined) this.adoptDraft(moveFrom, key);
      this.syncPrefill(key, changed);
      const next = this.computeSnapshot(key);
      const cached = this.internal.snapshotCache.get(key);
      if (!cached || !shallowEqualObject(cached, next)) {
        this.internal.snapshotCache.set(key, next);
        this.internal.emitter.emit();
      } else if (changed) {
        this.internal.emitter.emit();
      }
    });
    const offContributions = registry.subscribe(() => {
      this.internal.snapshotCache.clear();
      this.internal.emitter.emit();
    });

    ctx.effect(() => () => {
      offStore();
      offContributions();
      this.internal.buckets.clear();
      this.internal.snapshotCache.clear();
      this.internal.focusListeners.clear();
      this.internal.emitter.clear();
    });
  }

  // SDK, review and rewind actions post to one shared field. Capture it
  // when written, before React can mount a different project's composer.
  private syncPrefill(key: string, changed: boolean): void {
    const { composerPrefill, clearComposerPrefill } = useAppStore.getState();
    if (composerPrefill !== null && composerPrefill !== this.lastPrefill) {
      this.getOrCreateBucket(key).prefill = composerPrefill;
    } else if (changed && composerPrefill !== null) {
      // This value already belongs to its owner. The next project may
      // legitimately request exactly the same text.
      clearComposerPrefill();
      return;
    }
    this.lastPrefill = composerPrefill;
  }

  private adoptDraft(source: string, target: string): void {
    this.restoreDraft(target);
    const bucket = this.internal.buckets.get(source);
    const occupied = (value: ComposerSessionBucket | undefined) =>
      value && (value.draft || value.attachments.length || value.pendingAttachmentReads || value.sending || value.prefill);
    if (!bucket || !occupied(bucket) || occupied(this.internal.buckets.get(target))) return;
    this.internal.buckets.set(target, bucket);
    this.persist(target, bucket.draft);
    this.persist(source, "");
    this.internal.buckets.delete(source);
    this.internal.snapshotCache.delete(source);
  }

  private persist(key: string, text: string): void {
    this.storedDraftFlags.delete(key);
    if (typeof window === "undefined" || saveDraft(key, text) || this.storageWarning) return;
    this.storageWarning = true;
    queueMicrotask(() => {
      if (typeof window !== "undefined") useAppStore.getState().showToast("草稿暂时只能保留在当前页面，刷新前请先复制", "warning");
    });
  }

  private restoreDraft(key: string): void {
    if (this.loadedKeys.has(key)) return;
    this.loadedKeys.add(key);
    const draft = loadDraft(key);
    if (draft && !this.internal.buckets.has(key)) {
      this.internal.buckets.set(key, { draft, attachments: [], prefill: null });
      queueMicrotask(() => {
        if (typeof window !== "undefined" && key === this.targets.resolve().key && this.internal.buckets.get(key)?.draft === draft) {
          useAppStore.getState().showToast("已恢复本窗口上次未发送的文字，附件需重新添加", "info");
        }
      });
    }
  }

  private getOrCreateBucket(key: string): DraftBucket {
    this.restoreDraft(key);
    let bucket = this.internal.buckets.get(key);
    if (bucket === undefined) {
      bucket = { draft: "", prefill: null, attachments: [] };
      this.internal.buckets.set(key, bucket);
    }
    return bucket;
  }

  private computeSnapshot(resolvedKey: string): ComposerSnapshot {
    const isActive = resolvedKey === this.targets.resolve().key;
    this.restoreDraft(resolvedKey);
    const bucket = this.internal.buckets.get(resolvedKey);
    const app = useAppStore.getState();
    const contrib = this.internal.registry.getSnapshot();
    return {
      sessionKey: publicComposerKey(resolvedKey),
      draft: bucket?.draft ?? "",
      prefill: bucket?.prefill ?? null,
      attachments: bucket ? bucket.attachments : EMPTY_ATTACHMENTS,
      pendingAttachmentReads: bucket?.pendingAttachmentReads ?? 0,
      sending: bucket?.sending === true,
      managedFollowUpQueue: isActive ? app.managedFollowUpQueue : EMPTY_QUEUE,
      steeringQueue: isActive ? app.steeringQueue : EMPTY_UNKNOWN_QUEUE,
      followUpQueue: isActive ? app.followUpQueue : EMPTY_UNKNOWN_QUEUE,
      commands: app.commands,
      slashInterceptors: contrib.slashInterceptors,
      rewindHandlers: contrib.rewindHandlers,
    };
  }

  private invalidateAndEmit(key: string): void {
    const next = this.computeSnapshot(key);
    const prev = this.internal.snapshotCache.get(key);
    if (!prev || !shallowEqualObject(prev, next)) {
      this.internal.snapshotCache.set(key, next);
      this.internal.emitter.emit();
    }
  }

  getSnapshot(sessionKey?: string): ComposerSnapshot {
    const { key } = this.targets.resolve(sessionKey);
    const next = this.computeSnapshot(key);
    const cached = this.internal.snapshotCache.get(key);
    if (cached && shallowEqualObject(cached, next)) return cached;
    this.internal.snapshotCache.set(key, next);
    return next;
  }

  subscribe(listener: () => void): () => void {
    const rawUnsub = this.internal.emitter.add(listener);
    return trackContextEffect(this.ctx, rawUnsub);
  }

  /** Subscribe to focus requests for mounted composer inputs (auto-disposed with the caller's Fiber). */
  onFocusInput(listener: (sessionKey: string) => boolean | void): () => void {
    this.internal.focusListeners.add(listener);
    return trackContextEffect(this.ctx, () => {
      this.internal.focusListeners.delete(listener);
    });
  }

  /** Ask the active composer input for `sessionKey` to focus and place caret at the end. */
  focusInput(sessionKey?: string): boolean {
    const { key } = this.targets.resolve(sessionKey);
    if (this.internal.focusListeners.size === 0) return false;
    let handled = false;
    for (const listener of [...this.internal.focusListeners]) {
      try {
        if (listener(publicComposerKey(key)) !== false) handled = true;
      } catch (error) {
        console.error("[qianji-service:composerService] focus listener threw:", error);
      }
    }
    return handled;
  }

  /** Peek without consuming the restore notice or exposing the user's draft. */
  hasUnsentDraft(sessionKey: string): boolean {
    const { key } = this.targets.resolve(sessionKey);
    const bucket = this.internal.buckets.get(key);
    if (bucket) return !bucket.sending && (bucket.draft.trim() !== "" || bucket.attachments.length > 0);
    if (this.loadedKeys.has(key)) return false;
    const stored = this.storedDraftFlags.get(key) ?? (loadDraft(key).trim() !== "");
    this.storedDraftFlags.set(key, stored);
    return stored;
  }

  getDraft(sessionKey?: string): string {
    const { key } = this.targets.resolve(sessionKey);
    this.restoreDraft(key);
    return this.internal.buckets.get(key)?.draft ?? "";
  }

  private currentKey(key: string, bucket: ComposerSessionBucket): string | undefined {
    if (this.internal.buckets.get(key) === bucket) return key;
    for (const [name, value] of this.internal.buckets) if (value === bucket) return name;
    return undefined;
  }

  /** A first send may remount the input and assign a session before it finishes. */
  acquireDraftSend(sessionKey?: string): (() => void) | undefined {
    const { key } = this.targets.resolve(sessionKey);
    const bucket = this.getOrCreateBucket(key);
    if (bucket.sending || bucket.pendingAttachmentReads) return undefined;
    bucket.sending = true;
    this.invalidateAndEmit(key);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      bucket.sending = false;
      const target = this.currentKey(key, bucket);
      if (target !== undefined) this.invalidateAndEmit(target);
    };
  }

  /** Capture the actual bucket. A first send may move it to a new session
   * before acknowledgement. Never clear newer text or new attachments. */
  prepareDraftCommit(sessionKey?: string): () => void {
    const { key } = this.targets.resolve(sessionKey);
    const bucket = this.getOrCreateBucket(key);
    const { textRevision, attachments } = bucket;
    return () => {
      const target = this.currentKey(key, bucket);
      if (target === undefined) return;
      if (bucket.textRevision === textRevision) {
        bucket.draft = "";
        this.persist(target, "");
      }
      if (attachments.length) {
        bucket.attachments = bucket.attachments.filter(item => !attachments.includes(item));
      }
      this.invalidateAndEmit(target);
    };
  }

  setDraft(text: string, sessionKey?: string): void {
    const { key } = this.targets.resolve(sessionKey);
    const bucket = this.getOrCreateBucket(key);
    if (bucket.draft === text) return;
    bucket.draft = text;
    bucket.textRevision = (bucket.textRevision ?? 0) + 1;
    this.persist(key, text);
    this.invalidateAndEmit(key);
  }

  prefill(text: string, sessionKey?: string): void {
    const { key, isActive } = this.targets.resolve(sessionKey);
    if (isActive) {
      useAppStore.setState({ composerPrefill: text });
      this.invalidateAndEmit(key);
      return;
    }
    const bucket = this.getOrCreateBucket(key);
    bucket.prefill = text;
    this.invalidateAndEmit(key);
  }

  consumePrefill(sessionKey?: string): string | null {
    const { key, isActive } = this.targets.resolve(sessionKey);
    const bucket = this.internal.buckets.get(key);
    if (!bucket || bucket.prefill === null) return null;
    const value = bucket.prefill;
    bucket.prefill = null;
    if (isActive && useAppStore.getState().composerPrefill !== null) useAppStore.getState().clearComposerPrefill();
    this.invalidateAndEmit(key);
    return value;
  }

  addAttachments(items: readonly AttachmentPayload[], sessionKey?: string): void {
    if (items.length === 0) return;
    const { key } = this.targets.resolve(sessionKey);
    if (key.startsWith("side-chat:") && !this.loadedKeys.has(key)) return;
    const bucket = this.getOrCreateBucket(key);
    const merged = mergeAttachments(bucket.attachments, items);
    if (merged.length === bucket.attachments.length) return;
    bucket.attachments = merged;
    this.invalidateAndEmit(key);
  }

  removeAttachment(path: string, sessionKey?: string): void {
    const { key } = this.targets.resolve(sessionKey);
    const bucket = this.internal.buckets.get(key);
    if (!bucket) return;
    const filtered = bucket.attachments.filter((item) => item.path !== path);
    if (filtered.length === bucket.attachments.length) return;
    bucket.attachments = filtered;
    this.invalidateAndEmit(key);
  }

  /** A file picker may still be open when a temporary session is destroyed. */
  releaseTemporaryDraft(key: string): void {
    if (!key.startsWith("side-chat:")) return;
    this.internal.buckets.delete(key);
    this.internal.snapshotCache.delete(key);
    this.loadedKeys.delete(key);
  }

  clearAttachments(sessionKey?: string): void {
    const { key } = this.targets.resolve(sessionKey);
    const bucket = this.internal.buckets.get(key);
    if (!bucket || bucket.attachments.length === 0) return;
    bucket.attachments = [];
    this.invalidateAndEmit(key);
  }

  // Bind the read to the original draft even if a session is switched, assigned or closed.
  private async readAttachments(source: AttachmentSource, sessionKey?: string): Promise<AttachmentPayload[]> {
    const { key } = this.targets.resolve(sessionKey);
    if (key.startsWith("side-chat:") && !this.loadedKeys.has(key)) return [];
    const bucket = this.getOrCreateBucket(key);
    bucket.pendingAttachmentReads = (bucket.pendingAttachmentReads ?? 0) + 1;
    this.invalidateAndEmit(key);
    try {
      const loaded = await readComposerAttachments(source);
      if (loaded.length) bucket.attachments = mergeAttachments(bucket.attachments, loaded);
      return loaded;
    } finally {
      bucket.pendingAttachmentReads--;
      const target = this.currentKey(key, bucket);
      if (target !== undefined) this.invalidateAndEmit(target);
    }
  }

  async attachFiles(paths: readonly string[], sessionKey?: string): Promise<AttachmentPayload[]> {
    return paths.length ? this.readAttachments({ paths }, sessionKey) : [];
  }

  async attachImages(images: readonly File[], sessionKey?: string): Promise<AttachmentPayload[]> {
    return images.length ? this.readAttachments({ images }, sessionKey) : [];
  }

  async pickAttachments(sessionKey?: string): Promise<AttachmentPayload[]> {
    return this.readAttachments("picker", sessionKey);
  }

  moveQueuedMessage(id: string, direction: -1 | 1): void {
    useAppStore.getState().moveManagedFollowUp(id, direction);
  }

  removeQueuedMessage(id: string): void {
    useAppStore.getState().removeManagedFollowUp(id);
  }

  async steerQueuedMessage(id: string): Promise<void> {
    await useAppStore.getState().steerManagedFollowUp(id);
  }

  async refreshCommands(cwd?: string): Promise<void> {
    await useAppStore.getState().refreshCommands(cwd);
  }

  registerSlashInterceptor(interceptor: ClientSlashInterceptorContribution): () => void {
    const pluginId = interceptor.pluginId ?? resolveContextPluginId(this.ctx);
    const tagged = pluginId !== undefined && interceptor.pluginId === undefined
      ? { ...interceptor, pluginId }
      : interceptor;
    return registerContextEffect(this.ctx, () => this.internal.registry.registerSlashInterceptor(tagged));
  }

  registerRewindHandler(handler: ClientRewindHandlerContribution): () => void {
    const pluginId = handler.pluginId ?? resolveContextPluginId(this.ctx);
    const tagged = pluginId !== undefined && handler.pluginId === undefined
      ? { ...handler, pluginId }
      : handler;
    return registerContextEffect(this.ctx, () => this.internal.registry.registerRewindHandler(tagged));
  }

  async tryHandleSlashCommand(
    name: string,
    rawArgs: string,
    context?: Partial<WorkbenchSlotContext>,
  ): Promise<boolean> {
    const app = useAppStore.getState();
    const resolvedContext: WorkbenchSlotContext = {
      cwd: context?.cwd ?? app.cwd,
      sessionFile: context?.sessionFile !== undefined ? context.sessionFile : app.sessionFile,
      ...(context?.variant === undefined ? {} : { variant: context.variant }),
    };
    return this.internal.registry.tryHandleSlashCommand(name, rawArgs, resolvedContext);
  }

  hasRewindHandler(): boolean {
    return this.internal.registry.hasRewindHandler();
  }

  async tryHandleRewind(message: UiMessage): Promise<boolean> {
    return this.internal.registry.tryHandleRewind(message);
  }

  openRewindTimeline(): boolean {
    return this.internal.registry.openRewindTimeline();
  }

  listRewindableTurns(): RewindTurnSummary[] {
    return rewindController.listRewindableTurns();
  }

  async inspectRewindMessage(messageId: string): Promise<RewindTargetSummary | null> {
    return rewindController.inspectMessage(messageId);
  }

  async performRewind(params: {
    message: UiMessage;
    entryId?: string;
    mode?: RewindMode;
    protectDraft?: boolean;
  }): Promise<PerformedRewindResult | null> {
    return rewindController.performRewind(params);
  }
}
