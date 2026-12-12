import type { AppSettings } from "../types";
import { STORAGE_KEYS } from "./storageKeys";

export type UpdateMode = AppSettings["desktopUpdateMode"];
export interface UpdateRelease {
  version: string;
  notes: string;
  cached: boolean;
}

export interface UpdateProgress {
  downloaded: number;
  total: number | null;
}

export interface UpdatePorts {
  version(): Promise<string>;
  check(): Promise<UpdateRelease | null>;
  download(version: string, progress: (value: UpdateProgress) => void): Promise<void>;
  install(version: string): Promise<void>;
  active(): boolean;
  read(key: string): string | null;
  save(key: string, value: string): void;
}

interface UpdateSnapshot {
  phase: "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "installing" | "error";
  open: boolean;
  current: string;
  release?: UpdateRelease;
  progress?: UpdateProgress;
  checkedAt?: number;
  error?: string;
  notice?: "available" | "ready" | "updated" | "interrupted" | "failed";
  installedNotes?: string;
}

interface History {
  current?: string;
  pending?: { version: string; notes: string };
  checkedAt?: number;
}

function isUpgrade(from: string, to: string) {
  const parts = (version: string) => version.split("-")[0].split(".").map(Number);
  const a = parts(from);
  const b = parts(to);
  if (a.length !== 3 || b.length !== 3 || ![...a, ...b].every(Number.isSafeInteger)) return false;
  const difference = a.findIndex((value, i) => value !== b[i]);
  return difference >= 0 ? b[difference] > a[difference] : from.includes("-") && !to.includes("-");
}

function message(error: unknown) {
  return (error instanceof Error ? error.message : typeof error === "string" ? error : "") || "更新失败，请稍后再试。";
}

/** A single controller is shared by both shells, general settings and the background timer. */
export class DesktopUpdates {
  private snapshot: UpdateSnapshot = { phase: "idle", open: false, current: "" };
  private history: History = {};
  private listeners = new Set<() => void>();
  private loading?: Promise<void>;
  private mode: UpdateMode = "manual";
  private safeMode = false;

  constructor(private readonly ports: UpdatePorts) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  get = () => this.snapshot;

  private set(patch: Partial<UpdateSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private remember(patch: History) {
    this.history = { ...this.history, ...patch };
    try {
      this.ports.save(STORAGE_KEYS.desktopUpdate, JSON.stringify(this.history));
    } catch { /* Restricted storage only affects reminders. */ }
  }

  private async start() {
    try {
      const saved = JSON.parse(this.ports.read(STORAGE_KEYS.desktopUpdate) ?? "{}") as History;
      if (typeof saved?.current === "string") this.history = saved;
    } catch { /* No prior launch information. */ }
    const current = await this.ports.version();
    const { current: previous, pending, checkedAt } = this.history;
    const upgraded = previous && isUpgrade(previous, current);
    this.remember({ current, pending: undefined });
    this.set({
      current, checkedAt,
      notice: upgraded ? "updated" : pending && previous === current ? "interrupted" : undefined,
      installedNotes: pending?.version === current && typeof pending.notes === "string" ? pending.notes : undefined,
    });
  }

  initialize() {
    this.loading ??= this.start().catch(() => {
      this.loading = undefined;
      this.set({ phase: "error", error: "无法读取千机版本，请稍后重试。" });
    });
    return this.loading;
  }

  configure(mode: UpdateMode, safeMode: boolean) {
    this.mode = mode;
    this.safeMode = safeMode;
  }

  dismiss = () => {
    if (this.snapshot.phase !== "installing") this.set({ open: false, notice: undefined });
  };

  show = () => {
    const { phase, notice } = this.snapshot;
    this.set({ open: true, notice: undefined });
    if (["idle", "current", "error"].includes(phase) || notice === "interrupted") void this.check(true);
  };

  // Automatic checks stay silent on network errors. Keep an already verified
  // package available even if the network later goes offline.
  async check(manual = false) {
    if (!manual && (this.mode === "manual" || this.safeMode || this.snapshot.open || this.snapshot.notice)) return;
    if (["checking", "downloading", "installing", "ready"].includes(this.snapshot.phase)) return;
    this.set({ phase: "checking", release: undefined, progress: undefined, error: undefined, notice: undefined });
    await this.initialize();
    if (!this.snapshot.current) return;
    if (this.safeMode) {
      this.set({ phase: "error", error: "请退出安全模式后再更新。" });
      return;
    }
    try {
      const release = await this.ports.check();
      const checkedAt = Date.now();
      this.remember({ checkedAt });
      if (!release) {
        this.set({ phase: "current", checkedAt });
        return;
      }
      const autoDownload = !release.cached && this.mode === "auto" && !this.safeMode;
      const phase = release.cached ? "ready" : "available";
      this.set({ phase, release, checkedAt,
        notice: this.snapshot.open || autoDownload || (!manual && this.mode === "manual") ? undefined : phase });
      if (autoDownload) await this.download();
    } catch (error) {
      this.set({ phase: "error", error: message(error) });
    }
  }

  async download() {
    const { phase, release } = this.snapshot;
    if (phase !== "available" || !release) return;
    if (this.safeMode) {
      this.set({ error: "请退出安全模式后再更新。" });
      return;
    }
    this.set({ phase: "downloading", notice: undefined, error: undefined, progress: undefined });
    try {
      await this.ports.download(release.version, (progress) => {
        if (this.snapshot.phase === "downloading") this.set({ progress });
      });
      this.set({ phase: "ready", notice: this.snapshot.open ? undefined : "ready" });
    } catch (error) {
      this.set({ phase: "available", error: message(error), notice: this.snapshot.open ? undefined : "failed" });
    }
  }

  async install() {
    const { phase, release, open } = this.snapshot;
    if (!open || phase !== "ready" || !release) return;
    if (this.safeMode || this.ports.active()) {
      this.set({ error: this.safeMode ? "请退出安全模式后再更新。" : "还有任务在运行，请等任务完成后再重启更新。" });
      return;
    }
    this.set({ phase: "installing", error: undefined });
    this.remember({ pending: { version: release.version, notes: release.notes } });
    try {
      await this.ports.install(release.version);
    } catch (error) {
      this.remember({ pending: undefined });
      this.set({ phase: "error", error: message(error), release: undefined });
    }
  }
}
