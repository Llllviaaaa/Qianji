import { Context, type Plugin } from "@deepseek-ai/cordis";
import type { PluginChangedNotification, PluginInfo } from "@qianji/protocol";
import { describe, expect, it, vi } from "vitest";
import { createBuiltinCorePluginCoordinator } from "../src/kernel/runtime/builtinCorePlugins";
import { createSafeModeController, createSafeModeGatedTransport } from "../src/kernel/runtime/safeMode";
import { MenuService } from "../src/kernel/services/menuService";
import { ShortcutService } from "../src/kernel/services/shortcutService";
import { ClientContributionRegistry } from "../src/lib/clientContributions";
import { ClientSlotsService, SlotRegistry } from "../src/kernel/slots";
import {
  createClientPluginRuntime, getClientPluginErrors, getClientPluginRuntimeMeta,
  type ClientContextLike, type ClientPluginTransport, type ModuleLoaderGlobal,
} from "../src/lib/clientPluginRuntime";

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: Error) => void = () => {};
  const promise = new Promise<T>((success, failure) => { resolve = success; reject = failure; });
  return { promise, resolve, reject };
}

function plugin(id: string, etag = "one", tier: PluginInfo["tier"] = "user"): PluginInfo {
  return { id, name: id, tier, version: "1.0.0", status: "active", hasClient: true, hasHost: false,
    enabled: true, removable: true, overridesBuiltin: false, clientEtag: etag, watch: true };
}

function fixture(rows: PluginInfo[]) {
  const targetGlobal: { __ModuleLoader__?: ModuleLoaderGlobal } = {};
  const events: string[] = [];
  let changed = (_payload?: PluginChangedNotification) => {};
  const transport: ClientPluginTransport = {
    list: async () => rows,
    clientBundle: async ({ id }) => {
      const etag = rows.find(row => row.id === id)?.clientEtag ?? "none";
      return { etag, code: etag, notModified: false };
    },
    onChanged: listener => { changed = listener; return () => {}; },
    onTrustChanged: () => () => {},
  };
  const options = {
    transport, targetGlobal, modules: {},
    executeScript: async (code: string, id: string) => {
      events.push("script:" + id + ":" + code);
      targetGlobal.__ModuleLoader__?.load({
        id,
        factory: () => ({
          apply(ctx: Context) {
            events.push("mount:" + id + ":" + code);
            ctx.effect(() => () => { events.push("unmount:" + id + ":" + code); });
          },
        }),
      });
    },
  };
  return { options, events, signal: (reason: PluginChangedNotification["reason"], ...changedIds: string[]) =>
    changed({ reason, changedIds, plugins: rows }) };
}

describe("renderer plugin lifetimes", () => {
  it("never evaluates a workspace bundle returned after switching to another workspace", async () => {
    const rows = [plugin("ws-lifetime", "one", "workspace")];
    const { options, events } = fixture(rows);
    const started = deferred<void>();
    const release = deferred<void>();
    options.transport.clientBundle = async ({ workspace }) => {
      if (workspace === "alpha") { started.resolve(); await release.promise; }
      return { etag: "one", code: workspace ?? "unknown", notModified: false };
    };
    const runtime = createClientPluginRuntime<Plugin>(new Context(), options);
    try {
      runtime.setWorkspace("alpha");
      await started.promise;
      runtime.setWorkspace("beta");
      release.resolve();
      await runtime.sync();
      expect(events).toEqual(["script:ws-lifetime:beta", "mount:ws-lifetime:beta"]);
    } finally {
      release.resolve();
      await runtime.dispose();
    }
  });

  it("reloads exactly the requested fiber even if the bytes and configuration did not change", async () => {
    const rows = [plugin("reload-same"), plugin("unrelated")];
    const { options, events, signal } = fixture(rows);
    const runtime = createClientPluginRuntime<Plugin>(new Context(), options);
    try {
      await runtime.sync();
      events.length = 0;
      signal("reloaded", "reload-same");
      await runtime.sync();
      expect(events).toEqual(["script:reload-same:one", "unmount:reload-same:one", "mount:reload-same:one"]);
    } finally { await runtime.dispose(); }
  });

  it("removes live external plugins in Safe Mode even when the Host cannot list plugins", async () => {
    const rows = [plugin("offline-external"), plugin("offline-builtin", "one", "builtin")];
    const { options, events } = fixture(rows);
    const safe = createSafeModeController({ windowLike: null });
    let offline = false;
    options.transport.list = async () => {
      if (offline) throw new Error("Host offline");
      return rows;
    };
    const runtime = createClientPluginRuntime<Plugin>(new Context(), {
      ...options, transport: createSafeModeGatedTransport(options.transport, safe),
    });
    try {
      await runtime.sync();
      offline = true;
      safe.enable("hotkey");
      await runtime.sync();
      expect(events).toContain("unmount:offline-external:one");
      expect(events).not.toContain("unmount:offline-builtin:one");
      expect(getClientPluginRuntimeMeta("offline-external")).toBeUndefined();
      offline = false;
      safe.disable();
      await runtime.sync();
      expect(events.filter(value => value === "mount:offline-external:one")).toHaveLength(2);
    } finally { await runtime.dispose(); }
  });

  it("owns slots registered during async apply and cannot resurrect them after disposal", async () => {
    const root = new Context();
    const registry = new SlotRegistry();
    await root.plugin(ClientSlotsService, registry);
    const started = deferred<void>();
    const release = deferred<void>();
    const { options } = fixture([plugin("async-unload")]);
    options.executeScript = async (_, id) => {
      options.targetGlobal.__ModuleLoader__?.load({ id, factory: () => ({
        inject: ["slots"],
        async apply(ctx: Context) {
          ctx.slots.register("shell.overlays", { id: "during", component: () => null });
          started.resolve();
          await release.promise;
          ctx.slots.register("shell.overlays", { id: "late", component: () => null });
        },
      }) });
    };
    const runtime = createClientPluginRuntime<Plugin>(root, options);
    const mounting = runtime.sync();
    await started.promise;
    const disposing = runtime.dispose();
    release.resolve();
    await Promise.all([mounting, disposing]);
    expect(registry.getEntries("shell.overlays")).toEqual([]);
    expect(getClientPluginRuntimeMeta("async-unload")).toBeUndefined();
  });

  it("ignores rejection from the previous pending activation after a successful update", async () => {
    const rows = [plugin("pending-replaced")];
    const { options } = fixture(rows);
    const pending = deferred<unknown>();
    let attempt = 0;
    const root: ClientContextLike = {
      plugin: () => ++attempt === 1
        ? { state: 0, then: pending.promise.then.bind(pending.promise), dispose: async () => {} }
        : { state: 2, dispose: async () => {} },
    };
    const runtime = createClientPluginRuntime(root, options);
    try {
      await runtime.sync();
      rows[0] = plugin("pending-replaced", "two");
      await runtime.sync();
      pending.reject(new Error("stale activation"));
      await Promise.resolve();
      expect(getClientPluginRuntimeMeta("pending-replaced")?.etag).toBe("two");
      expect(getClientPluginErrors()["pending-replaced"]).toBeUndefined();
    } finally { await runtime.dispose(); }
  });

  it("lets an older descriptor release only its own registration", async () => {
    const root = new Context();
    const coordinator = createBuiltinCorePluginCoordinator(root);
    const off = coordinator.register([{ id: "same-descriptor", plugin: { apply() {} } }]);
    const applied = vi.fn();
    const release = coordinator.register([{ id: "same-descriptor", plugin: { apply: applied } }]);
    try {
      off();
      await coordinator.sync();
      expect(coordinator.isMounted("same-descriptor")).toBe(true);
      expect(applied).toHaveBeenCalledTimes(1);
      release();
      await coordinator.sync();
      expect(coordinator.isMounted("same-descriptor")).toBe(false);
    } finally { await coordinator.dispose(); }
  });

  it("cannot let a disposed caller replace live registrations before effect cleanup", async () => {
    const root = new Context();
    const registry = new SlotRegistry();
    const contributions = new ClientContributionRegistry();
    await root.plugin(ClientSlotsService, registry);
    await root.plugin(MenuService, { registry: contributions });
    await root.plugin(ShortcutService, { target: null });
    const register = (ctx: Pick<Context, "slots" | "menuService" | "shortcutService">, id: string) => {
      ctx.slots.register("shell.overlays", { id, component: () => null });
      ctx.menuService.register({ id, location: "menubar.tools", label: id, onSelect() {} });
      ctx.shortcutService.register({ id, key: "Ctrl+K", run() {} });
    };
    let late = () => {};
    const old = root.plugin({
      inject: ["slots", "menuService", "shortcutService"],
      apply({ slots, menuService, shortcutService }: Context) {
        late = () => register({ slots, menuService, shortcutService }, "overlay");
      },
    });
    await old;
    await old.dispose();
    register(root, "overlay");
    const current = registry.getEntries("shell.overlays")[0];
    const menu = contributions.getSnapshot().menuItems[0];
    const shortcut = root.shortcutService.getSnapshot().shortcuts[0];
    expect([current, menu, shortcut].every(Boolean)).toBe(true);
    late();
    expect.soft(registry.getEntries("shell.overlays")[0] === current, "slot").toBe(true);
    expect.soft(contributions.getSnapshot().menuItems[0] === menu, "menu").toBe(true);
    expect.soft(root.shortcutService.getSnapshot().shortcuts[0] === shortcut, "shortcut").toBe(true);
  });

  it("recovers builtins locally while a previous catalog read is still pending", async () => {
    const id = "offline-override";
    const safe = createSafeModeController({ windowLike: null });
    const remote = deferred<PluginInfo[]>();
    let offline = false;
    const coordinator = createBuiltinCorePluginCoordinator(new Context(), {
      safeMode: safe,
      descriptors: [{ id, plugin: { apply() {} } }],
      transport: { list: async () => offline ? remote.promise : [plugin(id)] },
    });
    try {
      await coordinator.sync();
      expect(coordinator.isMounted(id)).toBe(false);
      offline = true;
      const stale = coordinator.sync();
      safe.enable("hotkey");
      await coordinator.sync({ fetchList: false });
      expect(coordinator.isMounted(id)).toBe(true);
      offline = false;
      await coordinator.sync();
      remote.resolve([]);
      await stale;
      safe.disable();
      await coordinator.sync({ fetchList: false });
      expect(coordinator.isMounted(id)).toBe(false);
    } finally { remote.resolve([]); await coordinator.dispose(); }
  });

  it("keeps the builtin through async startup and offline Safe Mode exit until local activation succeeds", async () => {
    const id = "slow-override";
    const rows = [plugin(id)];
    const { options } = fixture(rows);
    const root = new Context();
    const safe = createSafeModeController({ windowLike: null });
    const started = deferred<void>();
    const finish = deferred<void>();
    let offline = false;
    options.transport.list = async () => {
      if (offline) throw new Error("Host offline");
      return rows;
    };
    options.executeScript = async () => {
      options.targetGlobal.__ModuleLoader__?.load({ id, factory: () => ({
        async apply() { started.resolve(); await finish.promise; },
      }) });
    };
    const coordinator = createBuiltinCorePluginCoordinator(root, {
      safeMode: safe,
      descriptors: [{ id, plugin: { apply() {} } }],
      transport: { list: options.transport.list },
    });
    const runtime = createClientPluginRuntime<Plugin>(root, {
      ...options, transport: createSafeModeGatedTransport(options.transport, safe),
    });
    try {
      const loading = runtime.sync();
      await started.promise;
      await coordinator.sync();
      expect(coordinator.isMounted(id)).toBe(true);
      finish.resolve();
      await loading;
      await coordinator.sync({ fetchList: false });
      expect(coordinator.isMounted(id)).toBe(false);
      offline = true;
      safe.enable("hotkey");
      await coordinator.sync({ fetchList: false });
      expect(coordinator.isMounted(id)).toBe(true);
      safe.disable();
      await Promise.all([runtime.sync(), coordinator.sync()]);
      expect(coordinator.isMounted(id)).toBe(true);
      offline = false;
      await runtime.sync();
      await coordinator.sync();
      expect(coordinator.isMounted(id)).toBe(false);
    } finally { finish.resolve(); await runtime.dispose(); await coordinator.dispose(); }
  });

  it("starts independent plugins in parallel, deduplicates syncs and discards an obsolete response", async () => {
    const rows = [plugin("slow"), plugin("peer")];
    const { options, events, signal } = fixture(rows);
    const started = deferred<void>();
    const stale = deferred<void>();
    const pendingPeer = deferred<void>();
    let calls = 0;
    options.transport.clientBundle = async ({ id }) => {
      if (id === "slow" && ++calls === 1) {
        started.resolve();
        await stale.promise;
        return { etag: "one", code: "obsolete", notModified: false };
      }
      const etag = id === "peer" ? "one" : "two";
      if (id === "peer") pendingPeer.resolve();
      return { etag, code: etag, notModified: false };
    };
    const runtime = createClientPluginRuntime<Plugin>(new Context(), options);
    try {
      const first = runtime.sync();
      await Promise.all([started.promise, pendingPeer.promise]);
      const again = runtime.sync();
      await Promise.resolve();
      rows[0] = plugin("slow", "two");
      signal("reloaded", "slow");
      await Promise.all([first, again, runtime.sync()]);
      expect(getClientPluginRuntimeMeta("slow")?.etag).toBe("two");
      stale.resolve();
      await runtime.sync();
      expect(calls).toBe(2);
      expect(events.some(event => event.includes("obsolete"))).toBe(false);
      expect(events.filter(event => event.startsWith("mount:peer:"))).toHaveLength(1);
    } finally { stale.resolve(); await runtime.dispose(); }
  });
});
