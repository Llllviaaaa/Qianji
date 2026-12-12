import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import {
  type PluginDependency, type PluginInfo, type PluginSwitchParams, type PluginSwitchPlan, type PluginTargetMode,
} from "@qianji/protocol";
import type { ResolvedCandidate } from "./plugin-candidates.ts";
import type { MountedFiber } from "./plugin-runtime-state.ts";
import { FEATURE_SLOT_CATALOG } from "./plugin-dev-catalog.ts";

function metadataStamp(p: ResolvedCandidate) {
  if (!p.dir || !p.hostEntry) return;
  try {
    const hash = createHash("sha256").update(JSON.stringify([p.tier, p.hostEntry, p.version]));
    const manifest = join(p.dir, "package.json");
    if (existsSync(manifest)) hash.update(readFileSync(manifest));
    return hash.update(readFileSync(p.hostEntry)).digest("hex");
  } catch {
    return undefined;
  }
}

/** Older plugins sometimes declare services only on the module export. Remember
 * observed metadata for this Host lifetime, never the module or its config. */
export class ObservedDependencies {
  private readonly entries = new Map<string, { stamp: string; inject: string[]; provides: string[] }>();
  private readonly seen = new WeakSet<MountedFiber>();

  observe(candidates: readonly ResolvedCandidate[], mounted: Map<string, MountedFiber>, errors: Map<string, string>) {
    const ids = new Set(candidates.map(item => item.id));
    for (const id of this.entries.keys()) if (!ids.has(id)) this.entries.delete(id);
    for (const p of candidates) {
      const fiber = mounted.get(p.id);
      if (!fiber || this.seen.has(fiber)) continue;
      this.seen.add(fiber);
      this.entries.delete(p.id);
      if (errors.has(p.id) || !p.hostEntry || !(fiber.inject.length || fiber.provides.length)) continue;
      const stamp = metadataStamp(p);
      if (stamp) this.entries.set(p.id, { stamp, inject: [...fiber.inject], provides: [...fiber.provides] });
    }
  }

  restore(plugins: PluginInfo[], candidates: readonly ResolvedCandidate[]) {
    const byId = new Map(candidates.map(p => [p.id, p]));
    for (const plugin of plugins) {
      if (plugin.enabled) continue;
      const p = byId.get(plugin.id);
      if (!p) continue;
      const learned = this.entries.get(p.id);
      const meta = learned && learned.stamp === metadataStamp(p) ? learned : p;
      if (meta.inject.length) plugin.inject = [...meta.inject];
      else delete plugin.inject;
      if (meta.provides.length) plugin.provides = [...meta.provides];
      else delete plugin.provides;
    }
  }
}

/** Use the winning manifest/Fiber only. No imports, dependency installation or trial mounts here. */
export function resolvePluginDependencies(ctx: Context, plugins: PluginInfo[], mode: PluginTargetMode, candidates: readonly ResolvedCandidate[]) {
  const byId = new Map(candidates.map(p => [p.id, p]));
  const providers = new Map<string, PluginInfo[]>();
  const failures = new Map<string, string[]>();
  const supports = (p: PluginInfo) => !p.targets || p.targets.includes(mode);
  const fail = (p: PluginInfo, message: string) => {
    failures.set(p.id, [...(failures.get(p.id) ?? []), p.name + " · " + message]);
  };
  for (const plugin of plugins) {
    if (!plugin.hasHost || !supports(plugin) || plugin.status === "untrusted") continue;
    for (const service of new Set(plugin.provides)) {
      providers.set(service, [...(providers.get(service) ?? []), plugin]);
    }
  }
  for (const [service, owners] of providers) {
    if (!owners.some(p => p.status === "active") && ctx.get(service) != null) {
      for (const p of owners) fail(p, "服务 " + service + " 已由当前主机提供，不能重复注册");
    }
  }
  for (const plugin of plugins) {
    delete plugin.dependencies;
    if (!supports(plugin)) continue;
    const deps: PluginDependency[] = [];
    // Only the UI that owns a feature slot can make it visible. An extension
    // with other surfaces, skills or a Host entry can still be useful without it.
    const candidate = byId.get(plugin.id);
    const slots = candidate?.clientSlots;
    if (slots?.length) {
      for (const feature of FEATURE_SLOT_CATALOG) {
        if (!slots.includes(feature.id) || plugin.id === feature.ownerPlugin) continue;
        const owner = plugins.find(p => p.id === feature.ownerPlugin && supports(p));
        if (!owner || owner.status === "untrusted") continue;
        const soleSurface = slots.length === 1 && !plugin.hasHost && !plugin.hasSkills;
        deps.push({
          id: owner.id, required: soleSurface && owner.tier === "builtin",
          reason: "界面入口 " + feature.id + " 由 " + owner.name + " 提供",
        });
      }
    }
    for (const service of new Set(plugin.inject)) {
      const options = providers.get(service) ?? [];
      const live = options.filter(item => item.status === "active");
      // Core buses and other fixed services are not switchable plugins.
      if (!live.length && ctx.get(service) != null) continue;
      const choices = live.length ? live : options;
      if (choices.length === 0) {
        fail(plugin, "当前模式缺少服务 " + service);
      } else if (choices.length > 1) {
        fail(plugin, "服务 " + service + " 有多个提供方，请先单独选择一个（" + choices.map(p => p.id).join("、") + "）");
      } else {
        const owner = choices[0];
        if (owner) deps.push({ id: owner.id, required: true, reason: "需要 " + service + " 服务" });
      }
    }
    if (plugin.tier === "builtin" && candidate?.tier === "builtin") {
      for (const dep of candidate.builtinDependencies ?? []) {
        const found = plugins.find(item => item.id === dep.id && supports(item));
        if (found?.tier === "builtin") deps.push(dep);
        else if (dep.required) fail(plugin, "缺少内置依赖 " + dep.id + "，请先恢复内置插件");
      }
    }
    if (deps.length) {
      const grouped = new Map<string, PluginDependency>();
      for (const dep of deps) {
        const prior = grouped.get(dep.id);
        grouped.set(dep.id, prior ? {
          id: dep.id, required: prior.required || dep.required, reason: prior.reason + "，" + dep.reason,
        } : dep);
      }
      plugin.dependencies = [...grouped.values()];
    }
  }
  return { providers, failures };
}

type Graph = ReturnType<typeof resolvePluginDependencies>;
type Preview = Omit<PluginSwitchPlan, "key">;

export function previewPluginSwitch(plugins: PluginInfo[], graph: Graph, request: PluginSwitchParams): Preview {
  const { changes, mode } = request;
  const blockers = new Set<string>();
  const warnings = new Set<string>();
  const byId = new Map(plugins.map(item => [item.id, item]));
  const explicit = new Map<string, boolean>();
  const steps = new Map<string, PluginSwitchPlan["steps"][number]>();
  const impacts: PluginSwitchPlan["impacts"] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const isOn = (item: PluginInfo) => item.scopes?.[mode] ?? item.enabled;
  const noteTrust = (p: PluginInfo) => {
    if (p.tier === "builtin") return;
    const source = p.tier === "workspace" ? "工作区" : "用户目录";
    warnings.add(`${p.name}（${p.id} v${p.version}，${source}）将运行外部代码。启用即完全信任，没有独立沙箱。`);
  };
  for (const { id, enabled } of changes) {
    if (explicit.has(id)) blockers.add("请勿重复指定插件 " + id);
    explicit.set(id, enabled);
    const p = byId.get(id);
    if (!p || p.status === "untrusted") blockers.add("插件不存在或工作区未受信任 · " + id);
    else if (p.targets && !p.targets.includes(mode)) blockers.add(p.name + " 不支持当前模式");
    else if (!enabled && p.canDisable === false) blockers.add(p.name + " 是受保护的运行组件，不能关闭");
  }
  function visit(p: PluginInfo, reason: string) {
    if (explicit.get(p.id) === false) {
      blockers.add(p.name + " 同时被要求关闭和启用，请调整选择");
      return;
    }
    if (visiting.has(p.id)) {
      blockers.add("插件循环依赖 · " + [...visiting, p.id].join(" → "));
      return;
    }
    if (visited.has(p.id)) return;
    visiting.add(p.id);
    for (const error of graph.failures.get(p.id) ?? []) blockers.add(error);
    if (p.status === "errored" && isOn(p)) blockers.add(p.name + " 启动失败，请先修复或重新加载");
    for (const dep of p.dependencies ?? []) {
      const owner = byId.get(dep.id);
      if (dep.required) {
        if (owner) visit(owner, p.name + " " + dep.reason);
        else blockers.add(p.name + " 缺少依赖 " + dep.id);
      } else if (!owner || !(explicit.get(owner.id) ?? isOn(owner))) {
        warnings.add(p.name + " · " + dep.reason);
      }
    }
    visiting.delete(p.id);
    visited.add(p.id);
    if (!isOn(p)) {
      noteTrust(p);
      steps.set(p.id, {
        id: p.id, name: p.name, tier: p.tier, version: p.version, enabled: true,
        automatic: !explicit.has(p.id), reason: explicit.has(p.id) ? "已选择启用" : reason,
      });
    }
  }

  for (const [id, enabled] of explicit) {
    const p = byId.get(id);
    if (!p || p.status === "untrusted" || (p.targets && !p.targets.includes(mode))) continue;
    if (enabled) visit(p, "已选择启用");
    else if (isOn(p) && p.canDisable !== false) {
      steps.set(id, {
        id, name: p.name, tier: p.tier, version: p.version,
        enabled: false, automatic: false, reason: "已选择停用",
      });
    }
  }

  for (const [service, owners] of graph.providers) {
    if (!owners.some(owner => steps.get(owner.id)?.enabled)) continue;
    const planned = owners.filter(owner => steps.get(owner.id)?.enabled ?? isOn(owner));
    if (planned.length > 1) blockers.add("服务 " + service + " 的提供方冲突 · " + planned.map(p => p.id).join("、"));
  }

  // Dependents retain their configured switches. Cordis suspends and resumes
  // them automatically, including already-enabled external consumers.
  const queue = [...steps.values()].map(({ id, enabled }) => ({ id, enabled }));
  const affected = new Set(steps.keys());
  for (const change of queue) {
    for (const child of plugins) {
      if (affected.has(child.id) || !isOn(child)) continue;
      const edge = child.dependencies?.find(dep => dep.id === change.id);
      if (!edge) continue;
      if (!edge.required && change.enabled) continue;
      if (edge.required) {
        if (change.enabled) noteTrust(child);
        else if (child.canDisable === false) blockers.add("受保护组件 " + child.name + " 依赖 " + change.id);
        affected.add(child.id);
        queue.push({ id: child.id, enabled: change.enabled });
      }
      const result = change.enabled ? "依赖就绪后可恢复" : "相关功能将暂停，保留开关和配置";
      impacts.push({ id: child.id, name: child.name, reason: edge.reason + "，" + result });
    }
  }
  return { mode, steps: [...steps.values()], blockers: [...blockers], warnings: [...warnings], impacts };
}
