import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import {
  errorMessage, type PluginSwitchParams, type PluginSwitchPlan,
} from "@qianji/protocol";
import { resolveCandidates, type ResolvedCandidate } from "./plugin-candidates.ts";
import { previewPluginSwitch, resolvePluginDependencies } from "./plugin-dependencies.ts";
import type { PluginManagerOptions } from "./plugin-manager.ts";
import { preflightTheme } from "./plugin-market-themes.ts";
import { pathComparisonKey } from "./plugin-paths.ts";
import type { PluginRuntimeState } from "./plugin-runtime-state.ts";
import { applyPluginScopePatch } from "./plugin-scopes.ts";
import { readPluginsStore, writePluginsStore } from "./plugin-store.ts";

type HostView = {
  ctx: Context;
  options: PluginManagerOptions;
  state: PluginRuntimeState;
  workspace?: string;
  trusted?: string;
};

function switchIdentity(p: ResolvedCandidate) {
  return [p.id, p.name, p.dir, p.version, p.tier, p.workspace, p.hostEntry, p.clientEntry,
    p.targets, p.scopes, p.enabled, p.canDisable, p.publicConfig, p.connectorProcess, p.connectors, p.clientSlots,
    p.builtinDependencies];
}


function inspect(view: HostView, params: PluginSwitchParams) {
  const { ctx, options, state, workspace, trusted } = view;
  const mode = options.hostMode ?? "agent";
  const candidates = resolveCandidates({
    ...options, builtins: options.builtins?.(trusted) ?? [], trustedWorkspace: trusted,
    bundledPluginsDirs: state.resolveBundledDirs(options.bundledPluginsDirs), warn: () => {},
  });
  const plugins = state.latestSnapshot.map(p => ({ ...p }));
  state.dependencies.restore(plugins, candidates);
  const graph = resolvePluginDependencies(ctx, plugins, mode, candidates);
  const plan = previewPluginSwitch(plugins, graph, params);
  if (params.mode !== mode) plan.blockers.push("请在对应的 Agent 工作台或 Bot 分身中切换插件");
  if (params.workspace && (!trusted || pathComparisonKey(params.workspace) !== pathComparisonKey(trusted))) {
    plan.blockers.push("工作区未受信任或已切换，请在当前受信任的工作区重新预览");
  }
  // A subsequent sync rescans every tier. Reject unobserved changes instead of
  // letting a new override or workspace plugin start as a side effect.
  if (JSON.stringify(candidates.map(switchIdentity)) !== JSON.stringify(state.latestCandidates.map(switchIdentity))) {
    plan.blockers.push("插件清单或开关已变化，请重新加载插件再预览");
  }
  const byId = new Map(candidates.map(p => [p.id, p]));
  const themes = plan.steps.filter(step => step.enabled && byId.get(step.id)?.origin?.kind === "theme");
  if (themes.length > 1) plan.blockers.push("一次只能选择一个主题");
  if (themes.length) {
    for (const p of plugins.filter(p => p.enabled && p.origin?.kind === "theme")) {
      if (!plan.steps.some(step => step.id === p.id)) {
        plan.impacts.push({ id: p.id, name: p.name, reason: "应用新主题时将停用当前主题" });
      }
    }
  }

  const digest = createHash("sha256");
  const inspectIds = new Set(plan.impacts.map(item => item.id));
  for (const step of plan.steps) {
    if (Object.hasOwn(Object.prototype, step.id)) plan.blockers.push("不支持此插件标识 " + step.id);
    if (step.enabled) inspectIds.add(step.id);
  }
  for (const id of inspectIds) {
    const candidate = byId.get(id);
    if (!candidate) continue;
    if (candidate.manifestError) plan.blockers.push(id + " 清单损坏，请先修复插件");
    if (!candidate.dir) continue;
    const manifest = join(candidate.dir, "package.json");
    try {
      if (existsSync(manifest)) {
        const raw = readFileSync(manifest);
        digest.update(raw);
        if (candidate.versionError && plan.steps.some(s => s.enabled && s.id === id)) plan.blockers.push(candidate.versionError);
      }
      for (const file of [candidate.hostEntry, candidate.clientEntry]) {
        if (file) digest.update(readFileSync(file));
      }
    } catch {
      plan.blockers.push(id + " 入口文件已变化或无法读取，请重新加载");
    }
  }
  const store = readPluginsStore(options.dataDir);
  digest.update(JSON.stringify([workspace, trusted, options.version, mode, params.changes, params.workspace,
    candidates.map(switchIdentity), store, plugins.map(p => [p.id, p.status, p.inject, p.provides]), plan]));
  return { plan, signature: digest.digest("hex"), store, byId, themes };
}

const stale = "插件状态、来源或依赖已变化，请重新预览并确认";

/** Plans are local to this Host. Both operations run inside the manager's mutation queue. */
export class PluginSwitches {
  private readonly receipts = new Map<string, string>();

  plan(view: HostView, params: PluginSwitchParams): PluginSwitchPlan {
    const { plan, signature } = inspect(view, params);
    const key = randomUUID();
    if (!plan.blockers.length) {
      const oldest = this.receipts.keys().next().value;
      if (oldest && this.receipts.size >= 64) this.receipts.delete(oldest);
      this.receipts.set(key, signature);
    }
    return { ...plan, key };
  }

  async apply(
    current: () => HostView,
    params: PluginSwitchParams & { key: string },
    reconcile: (ids: Set<string>) => Promise<unknown>,
  ) {
    const accepted = this.receipts.get(params.key);
    this.receipts.delete(params.key);
    if (!accepted) throw new Error(stale);
    let preview = inspect(current(), params);
    if (preview.signature !== accepted || preview.plan.blockers.length) throw new Error(stale);
    const { state, options } = current();
    const { dataDir } = options;
    if (preview.themes.length) {
      for (const theme of preview.themes) await preflightTheme(dataDir, theme.id, options.version);
      preview = inspect(current(), params);
      if (preview.signature !== accepted || preview.plan.blockers.length) throw new Error(stale);
    }
    const { plan, store, byId } = preview;
    if (!plan.steps.length) return;
    const draft = structuredClone(store);
    const ids = new Set<string>();
    for (const { id, enabled } of plan.steps) {
      const p = byId.get(id);
      if (!p || !p.targets.includes(params.mode) || (!enabled && !p.canDisable)) throw new Error(stale);
      const nextScopes = { ...p.scopes, [params.mode]: enabled };
      if (!options.hostMode && !enabled) nextScopes.bot = false;
      applyPluginScopePatch(draft, { dataDir, id, workspace: p.workspace, canDisable: p.canDisable, nextScopes });
      ids.add(id);
    }
    writePluginsStore(dataDir, draft);
    try {
      await reconcile(ids);
      for (const { id, enabled } of plan.steps) {
        const result = state.latestSnapshot.find(p => p.id === id);
        if (result?.status !== (enabled ? "active" : "disabled")) throw new Error(id + " 未能按计划切换");
      }
      for (const change of params.changes) {
        if (change.enabled && state.latestSnapshot.find(p => p.id === change.id)?.status !== "active") {
          throw new Error(change.id + " 依赖尚未就绪");
        }
      }
    } catch (error) {
      writePluginsStore(dataDir, store);
      await reconcile(ids);
      throw new Error(errorMessage(error) + "，已还原先前的插件开关", { cause: error });
    }
  }
}
