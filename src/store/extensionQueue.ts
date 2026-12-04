/**
 * FIFO queues for interactive Host `ui/request` dialogs (permission approvals
 * and question prompts). Prevents concurrent tool calls or subagents from
 * overwriting an active prompt, matches responses by `requestId`, and migrates
 * pending prompts when `connect()` creates a new `runtimeId` for the same
 * session file.
 */
import { normalizeLocalPath } from "../lib/pathIdentity";
import type { ExtensionUIRequest } from "../types";

export interface EnqueueExtensionResult {
  readonly head: ExtensionUIRequest | null;
  readonly count: number;
  readonly added: boolean;
}

export interface TakeExtensionResult {
  readonly target: ExtensionUIRequest | null;
  readonly head: ExtensionUIRequest | null;
  readonly count: number;
}

export interface CancelExtensionImpact {
  readonly runtimeId: string;
  readonly head: ExtensionUIRequest | null;
  readonly count: number;
}

function sessionKeyOf(sessionFile: string | null | undefined): string | null {
  if (typeof sessionFile !== "string" || sessionFile.trim() === "") return null;
  return normalizeLocalPath(sessionFile);
}

function upsertInQueue(queue: ExtensionUIRequest[], request: ExtensionUIRequest): boolean {
  const idx = queue.findIndex((item) => item.id === request.id);
  if (idx >= 0) {
    queue[idx] = request;
    return false;
  }
  queue.push(request);
  return true;
}

function removeFromQueue(queue: ExtensionUIRequest[], requestId: string): ExtensionUIRequest | null {
  const idx = queue.findIndex((item) => item.id === requestId);
  if (idx < 0) return null;
  const [removed] = queue.splice(idx, 1);
  return removed ?? null;
}

export class ExtensionRequestQueues {
  private readonly byRuntime = new Map<string, ExtensionUIRequest[]>();
  private readonly bySession = new Map<string, ExtensionUIRequest[]>();
  private readonly runtimeSession = new Map<string, string>();

  enqueue(
    runtimeId: string,
    sessionFile: string | null | undefined,
    request: ExtensionUIRequest,
  ): EnqueueExtensionResult {
    let runtimeQueue = this.byRuntime.get(runtimeId);
    if (runtimeQueue === undefined) {
      runtimeQueue = [];
      this.byRuntime.set(runtimeId, runtimeQueue);
    }
    const added = upsertInQueue(runtimeQueue, request);

    const sKey = sessionKeyOf(sessionFile) ?? this.runtimeSession.get(runtimeId) ?? null;
    if (sKey !== null) {
      this.runtimeSession.set(runtimeId, sKey);
      let sessionQueue = this.bySession.get(sKey);
      if (sessionQueue === undefined) {
        sessionQueue = [];
        this.bySession.set(sKey, sessionQueue);
      }
      upsertInQueue(sessionQueue, request);
    }

    return {
      head: runtimeQueue[0] ?? null,
      count: runtimeQueue.length,
      added,
    };
  }

  adoptSession(
    runtimeId: string,
    sessionFile: string | null | undefined,
  ): { readonly head: ExtensionUIRequest | null; readonly count: number } {
    const sKey = sessionKeyOf(sessionFile);
    let runtimeQueue = this.byRuntime.get(runtimeId);
    if (sKey !== null) {
      this.runtimeSession.set(runtimeId, sKey);
      const sessionQueue = this.bySession.get(sKey);
      if (sessionQueue !== undefined && sessionQueue.length > 0) {
        if (runtimeQueue === undefined) {
          runtimeQueue = [];
          this.byRuntime.set(runtimeId, runtimeQueue);
        }
        for (const item of sessionQueue) {
          upsertInQueue(runtimeQueue, item);
        }
      }
    }
    return {
      head: runtimeQueue?.[0] ?? null,
      count: runtimeQueue?.length ?? 0,
    };
  }

  take(runtimeId: string, requestId?: string): TakeExtensionResult {
    const runtimeQueue = this.byRuntime.get(runtimeId);
    if (runtimeQueue === undefined || runtimeQueue.length === 0) {
      return { target: null, head: null, count: 0 };
    }
    const targetId = requestId !== undefined && requestId !== "" ? requestId : runtimeQueue[0]?.id;
    if (targetId === undefined) {
      return { target: null, head: runtimeQueue[0] ?? null, count: runtimeQueue.length };
    }
    const target = removeFromQueue(runtimeQueue, targetId);
    if (runtimeQueue.length === 0) {
      this.byRuntime.delete(runtimeId);
    }
    if (target !== null) {
      for (const [sKey, sessionQueue] of this.bySession.entries()) {
        removeFromQueue(sessionQueue, target.id);
        if (sessionQueue.length === 0) this.bySession.delete(sKey);
      }
      for (const [otherRuntimeId, otherQueue] of this.byRuntime.entries()) {
        if (otherRuntimeId === runtimeId) continue;
        removeFromQueue(otherQueue, target.id);
        if (otherQueue.length === 0) this.byRuntime.delete(otherRuntimeId);
      }
    }
    const remaining = this.byRuntime.get(runtimeId);
    return {
      target,
      head: remaining?.[0] ?? null,
      count: remaining?.length ?? 0,
    };
  }

  cancel(requestId: string): CancelExtensionImpact[] {
    const impacts: CancelExtensionImpact[] = [];
    for (const [runtimeId, queue] of this.byRuntime.entries()) {
      const removed = removeFromQueue(queue, requestId);
      if (removed !== null) {
        if (queue.length === 0) this.byRuntime.delete(runtimeId);
        impacts.push({
          runtimeId,
          head: queue[0] ?? null,
          count: queue.length,
        });
      }
    }
    for (const [sKey, queue] of this.bySession.entries()) {
      removeFromQueue(queue, requestId);
      if (queue.length === 0) this.bySession.delete(sKey);
    }
    return impacts;
  }

  clearRuntime(runtimeId: string, clearSession = false): void {
    this.byRuntime.delete(runtimeId);
    const sKey = this.runtimeSession.get(runtimeId);
    if (clearSession && sKey !== undefined) {
      this.bySession.delete(sKey);
    }
    this.runtimeSession.delete(runtimeId);
  }

  headOf(runtimeId: string): ExtensionUIRequest | null {
    return this.byRuntime.get(runtimeId)?.[0] ?? null;
  }

  countOf(runtimeId: string): number {
    return this.byRuntime.get(runtimeId)?.length ?? 0;
  }
}

export class IsolatedExtensionQueue {
  private readonly items: ExtensionUIRequest[] = [];

  enqueue(request: ExtensionUIRequest): ExtensionUIRequest | null {
    upsertInQueue(this.items, request);
    return this.items[0] ?? null;
  }

  take(requestId?: string): { readonly target: ExtensionUIRequest | null; readonly head: ExtensionUIRequest | null } {
    const targetId = requestId !== undefined && requestId !== "" ? requestId : this.items[0]?.id;
    const target = targetId === undefined ? null : removeFromQueue(this.items, targetId);
    return { target, head: this.items[0] ?? null };
  }

  cancel(requestId: string): ExtensionUIRequest | null {
    removeFromQueue(this.items, requestId);
    return this.items[0] ?? null;
  }

  clear(): void {
    this.items.length = 0;
  }

  head(): ExtensionUIRequest | null {
    return this.items[0] ?? null;
  }
}
