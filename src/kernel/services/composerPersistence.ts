import { useAppStore } from "../../store";
import { HARNESS_SESSION_PREFIX } from "../../lib/harnessRuntime";
import type { ComposerSessionBucket } from "./composerDraft";
import { loadDraft, saveDraft } from "./draftStorage";
import { keptDraftKey, readKept, sweepKeptDrafts, updateKept } from "./keptDraft";

function warn(message: string) {
  queueMicrotask(() => {
    if (typeof window !== "undefined") useAppStore.getState().showToast(message, "warning");
  });
}

function activeWorkspace(key: string) {
  const app = useAppStore.getState();
  return app.sessionFile === HARNESS_SESSION_PREFIX + key ? app.cwd : undefined;
}

export class ComposerPersistence {
  readonly loaded = new Set<string>();
  private readonly flags = new Map<string, { exists: boolean; expiresAt?: number }>();
  private warned = false;
  private timer?: ReturnType<typeof setTimeout>;
  private nextExpiry = Infinity;
  private onChange?: () => void;

  watch(buckets: Map<string, ComposerSessionBucket>, notify: () => void) {
    const refresh = () => {
      clearTimeout(this.timer);
      this.nextExpiry = Infinity;
      this.flags.clear();
      for (const bucket of buckets.values()) {
        const kept = bucket.kept;
        if (kept && readKept(kept.key)?.saved.revision !== kept.revision) bucket.kept = undefined;
      }
      this.schedule(sweepKeptDrafts());
      notify();
    };
    this.onChange = refresh;
    this.schedule(sweepKeptDrafts());
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith("qianji:kept-draft:v1:")) refresh();
    };
    if (typeof window !== "undefined") window.addEventListener?.("storage", onStorage);
    return () => {
      clearTimeout(this.timer);
      if (typeof window !== "undefined") window.removeEventListener?.("storage", onStorage);
    };
  }

  private schedule(deadline: number) {
    if (deadline >= this.nextExpiry || !this.onChange) return;
    clearTimeout(this.timer);
    this.nextExpiry = deadline;
    this.timer = setTimeout(this.onChange, Math.max(0, deadline - Date.now()));
  }

  peek(key: string, cwd?: string): boolean {
    if (this.loaded.has(key)) return false;
    const lookup = cwd ? keptDraftKey(cwd, key) : key;
    const flag = this.flags.get(lookup);
    if (flag && (!flag.expiresAt || flag.expiresAt > Date.now())) return flag.exists;
    const here = Boolean(loadDraft(key).trim());
    const expiresAt = !here && cwd ? readKept(lookup)?.saved.expiresAt : undefined;
    const exists = here || expiresAt !== undefined;
    this.flags.set(lookup, { exists, expiresAt });
    return exists;
  }

  restore(key: string, buckets: Map<string, ComposerSessionBucket>, active: () => boolean) {
    if (this.loaded.has(key)) return;
    const here = loadDraft(key);
    const cwd = activeWorkspace(key);
    // Looking at a background handle before navigation must not consume
    // the opportunity to restore its project-scoped draft once it is active.
    if (!here && !cwd && !active() && !key.startsWith("side-chat:")) return;
    this.loaded.add(key);
    const local = cwd ? readKept(keptDraftKey(cwd, key)) : undefined;
    const draft = here || local?.text;
    if (!draft || buckets.has(key)) return;
    const kept = local?.text === draft ? local.saved : undefined;
    buckets.set(key, { draft, attachments: [], prefill: null, kept });
    queueMicrotask(() => {
      if (typeof window !== "undefined" && active() && buckets.get(key)?.draft === draft) {
        useAppStore.getState().showToast(kept
          ? "已恢复本机保留的草稿文字，附件需重新添加"
          : "已恢复本窗口上次未发送的文字，附件需重新添加", "info");
      }
    });
  }

  retain(key: string, bucket: ComposerSessionBucket, keep: boolean) {
    const cwd = activeWorkspace(key);
    if (!cwd || bucket.sending || !bucket.draft.trim() || keep === Boolean(bucket.kept)) return;
    try {
      bucket.kept = updateKept(keptDraftKey(cwd, key), keep ? bucket.draft : "", bucket.kept);
      if (bucket.kept) this.schedule(bucket.kept.expiresAt);
      useAppStore.getState().showToast(keep
        ? "仅文字保留在本机 7 天，发送或清空后移除。附件需重新添加"
        : "已取消本机保留，文字仍在本窗口", "info");
    } catch (error) {
      if (error instanceof Error) warn(error.message);
    }
  }

  persist(key: string, text: string, bucket?: ComposerSessionBucket) {
    if (typeof window === "undefined") return;
    if (bucket?.kept) {
      try {
        bucket.kept = updateKept(bucket.kept.key, text, bucket.kept);
      } catch (error) {
        bucket.kept = undefined;
        if (error instanceof Error) warn(error.message);
      }
    }
    if (saveDraft(key, text) || this.warned) return;
    this.warned = true;
    warn("草稿暂时只能保留在当前页面，刷新前请先复制");
  }
}
