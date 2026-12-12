/**
 * Internal view of committed slot contributions. Kept separate from election and its
 * subscriptions so opening a diagnostic does not invoke third-party predicates or
 * cause a render cycle. Never retain component props, selected values or screenshots.
 */
import type { Context } from "@deepseek-ai/cordis";
import { errorMessage } from "@qianji/protocol";
import type { SlotRegistry } from "./registry";
import type { SlotEntryRecord, SlotFactoryEntryRecord, SlotKind, SlotScope, SlotWrapperRecord } from "./types";

type Contribution = SlotEntryRecord | SlotFactoryEntryRecord | SlotWrapperRecord;
export type ActivityKind = SlotKind | "factory" | "wrapper";
type Registration = Pick<Contribution, "id" | "registeredSeq" | "pluginId" | "tier"> & {
  slotKey: string;
  kind?: ActivityKind;
  scope?: SlotScope;
  keys?: readonly string[];
  dependencies: readonly string[];
};

interface Match {
  scopeKey: string;
  routeKey?: string;
  hidden?: boolean;
  kind: ActivityKind;
}

interface Hit extends Match {
  seq: number;
  count: number;
  timestamp: number;
}

interface Failure {
  reason: string;
  scopeKey?: string;
  routeKey?: string;
  lastResort: boolean;
  timestamp: number;
}

export interface SlotActivityRow {
  slotKey: string;
  entryId: string;
  kind: ActivityKind;
  scope: SlotScope;
  routeKey?: string;
  tier: string;
  status: "mounted" | "hidden" | "recent" | "waiting" | "failed" | "abdicated";
  count: number;
  reason?: string;
  providerIds: string[];
  recentProviderId?: string;
  override?: string;
  timestamp?: number;
}

function dependenciesOf(context: Context | undefined): string[] {
  // Cordis resolves both array and object inject declarations to a map on the fiber.
  const fiber = context?.fiber;
  const inject = fiber && "inject" in fiber ? fiber.inject : undefined;
  return inject && typeof inject === "object" ? Object.keys(inject).sort() : [];
}

const trackers = new WeakMap<SlotRegistry, SlotActivity>();
export function slotActivity(registry: SlotRegistry): SlotActivity {
  let tracker = trackers.get(registry);
  if (!tracker) {
    tracker = new SlotActivity();
    trackers.set(registry, tracker);
  }
  return tracker;
}

const RECENT_LIMIT = 96;
export class SlotActivity {
  private readonly registrations = new Map<number, Registration>();
  private readonly active = new Map<string, Hit>();
  private readonly recent = new Map<string, Hit>();
  private readonly failures = new Map<number, Failure>();
  private readonly listeners = new Set<() => void>();
  private version = 0;
  private scheduled = false;

  getVersion = () => this.version;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };

  private changed() {
    this.version++;
    if (this.scheduled || !this.listeners.size) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      for (const listener of this.listeners) listener();
    });
  }

  register(entry: Contribution, ctx?: Context) {
    const { id, registeredSeq, pluginId, tier } = entry;
    const base = { id, registeredSeq, pluginId, tier, dependencies: dependenciesOf(ctx) };
    this.registrations.set(registeredSeq, "factoryKey" in entry
      ? { ...base, slotKey: "factory:" + entry.factoryKey, kind: "factory", scope: entry.scope }
      : "children" in entry
        ? { ...base, slotKey: entry.slotKey, keys: entry.keys }
        : { ...base, slotKey: "wrap:" + entry.slotKey, kind: "wrapper" });
    this.changed();
  }

  remove(seq: number) {
    if (!this.registrations.delete(seq)) return;
    this.failures.delete(seq);
    for (const items of [this.active, this.recent]) {
      for (const [key, hit] of items) if (hit.seq === seq) items.delete(key);
    }
    this.changed();
  }

  reset() {
    this.registrations.clear();
    this.active.clear();
    this.recent.clear();
    this.failures.clear();
    this.changed();
  }

  /** Count identical live occurrences together. Cleanup is idempotent across StrictMode replays. */
  mount(seq: number, match: Match): () => void {
    if (!this.registrations.has(seq)) return () => undefined;
    const key = JSON.stringify([seq, match.kind, match.scopeKey, match.routeKey, Boolean(match.hidden)]);
    const hit = this.active.get(key) ?? { ...match, seq, count: 0, timestamp: Date.now() };
    hit.count++;
    this.active.set(key, hit);
    this.failures.delete(seq);
    this.recent.delete(key);
    this.changed();
    let mounted = true;
    return () => {
      if (!mounted || this.active.get(key) !== hit) return;
      mounted = false;
      if (--hit.count === 0) {
        this.active.delete(key);
        this.recent.set(key, { ...hit });
        const oldest = this.recent.keys().next();
        if (this.recent.size > RECENT_LIMIT && !oldest.done) this.recent.delete(oldest.value);
      }
      this.changed();
    };
  }

  fail(seq: number, error: unknown, scopeKey: string, routeKey: string | undefined, lastResort: boolean) {
    if (!this.registrations.has(seq)) return;
    const reason = errorMessage(error).slice(0, 500);
    const prior = this.failures.get(seq);
    if (prior?.reason === reason && prior.scopeKey === scopeKey && prior.routeKey === routeKey && prior.lastResort === lastResort) return;
    this.failures.set(seq, { reason, scopeKey, routeKey, lastResort, timestamp: Date.now() });
    this.changed();
  }

  inspect(registry: SlotRegistry, pluginId: string, sessionId: string | null) {
    const currentScope = sessionId ? "session:" + sessionId : "session:none";
    const inScope = (hit: { scopeKey?: string }) => !hit.scopeKey || hit.scopeKey === "root" || hit.scopeKey === currentScope;
    const active = [...this.active.values()].filter(inScope);
    const recent = [...this.recent.values()].filter(inScope).reverse();
    const dependencies = new Set<string>();
    const rows: SlotActivityRow[] = [];
    for (const reg of this.registrations.values()) {
      if (reg.pluginId !== pluginId) continue;
      for (const dep of reg.dependencies) dependencies.add(dep);
      const { slotKey, id: entryId, registeredSeq: seq, tier } = reg;
      const spec = registry.getSlotSpec(reg.kind === "wrapper" ? slotKey.slice(5) : slotKey);
      const scope = reg.scope ?? spec?.scope ?? "root";
      const kind = reg.kind ?? spec?.kind ?? "single";
      const fault = this.failures.get(seq);
      const record = registry.abdication.getRecord(slotKey, entryId);
      const hasRecord = record?.pluginId === pluginId;
      const failure = fault && inScope(fault) && (fault.lastResort || hasRecord) ? fault : undefined;
      const own = active.filter(hit => hit.seq === seq);
      const last = recent.find(hit => hit.seq === seq);
      const common = { slotKey, entryId, tier, scope, kind, override: registry.overrides.get(slotKey) };
      const matches = own.length ? own : last ? [last] : [];
      for (const hit of matches) {
        if ((failure || hasRecord) && !hit.count) continue;
        rows.push({
          ...common, kind: hit.kind, routeKey: hit.routeKey,
          status: !hit.count ? "recent" : hit.hidden ? "hidden" : "mounted",
          count: hit.count, providerIds: hit.count && !hit.hidden ? [pluginId] : [], timestamp: hit.timestamp,
        });
      }
      if (own.length && !failure && !hasRecord) continue;
      if (!failure && !hasRecord && last) continue;
      const routeKey = failure?.routeKey ?? last?.routeKey;
      const timestamp = failure?.timestamp ?? (hasRecord ? record.timestamp : undefined);
      const visited = new Set<string>();
      let next = record?.fallbackEntryId;
      while (next && !visited.has(next)) {
        visited.add(next);
        const skipped = registry.abdication.getRecord(slotKey, next);
        if (!skipped) break;
        next = skipped.fallbackEntryId;
      }
      const providerOf = (hit: Hit) => {
        const provider = this.registrations.get(hit.seq);
        if (!provider || provider.slotKey !== slotKey || hit.hidden || hit.seq === seq) return;
        if (kind === "keyed" && (routeKey !== undefined ? hit.routeKey !== routeKey
          : !reg.keys?.includes(hit.routeKey ?? ""))) return;
        if (kind === "chain" && provider.id !== next) return;
        if (kind === "list" || kind === "wrapper") return;
        return provider.pluginId;
      };
      const providers = new Set(active.map(providerOf).filter((id): id is string => Boolean(id)));
      const recentProviderId = hasRecord && !providers.size && timestamp !== undefined
        ? recent.filter(hit => hit.timestamp >= timestamp).map(providerOf).find(Boolean)
        : undefined;
      rows.push({
        ...common, routeKey: routeKey ?? reg.keys?.join(" / "), count: 0, providerIds: [...providers],
        status: hasRecord ? "abdicated" : failure ? "failed" : "waiting",
        reason: failure?.reason ?? (hasRecord ? record.reason.slice(0, 500) : undefined),
        timestamp, recentProviderId,
      });
    }
    return { rows, dependencies: [...dependencies].sort() };
  }
}
