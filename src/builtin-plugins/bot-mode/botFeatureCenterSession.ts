import type { BotRpcClient } from "@qianji/client";
import type { PluginInfo, PluginSwitchParams, PluginSwitchPlan } from "@qianji/protocol";
import { configuredForBot, mountedInBot } from "./botFeatureCenterModel";
import { needsBotSnapshot, readFeatureCenterSnapshot } from "./botFeatureRpc";

export interface FeatureReview {
  readonly title: string;
  readonly request: PluginSwitchParams;
  readonly plan: PluginSwitchPlan;
}

export interface FeatureSessionState {
  readonly phase: "loading" | "ready" | "planning" | "review" | "applying" | "offline";
  readonly plugins: readonly PluginInfo[];
  readonly review?: FeatureReview;
  readonly notice?: { readonly text: string; readonly error: boolean };
}

const failure = (text: string) => ({ text, error: true });
const offline: FeatureSessionState = {
  phase: "offline", plugins: [], notice: failure("暂时无法读取分身状态。恢复连接后可以重试。"),
};

export function planCanApply(plan: PluginSwitchPlan): boolean {
  return Boolean(plan.key && plan.mode === "bot" && plan.steps.length && !plan.blockers.length);
}

/** A plan is a one-use receipt. Never replay it after switching hosts or changing plugins in another window. */
export class BotFeatureCenterSession {
  private readonly listeners = new Set<() => void>();
  private state: FeatureSessionState;
  private generation = 0;

  constructor(private readonly rpc: BotRpcClient | undefined) {
    this.state = rpc ? { phase: "loading", plugins: [] } : offline;
  }

  get = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private set(next: FeatureSessionState) {
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  start = () => {
    const rpc = this.rpc;
    if (!rpc) return;
    const connection = rpc.subscribe(() => {
      if (rpc.getSnapshot().connected) void this.refresh();
      else {
        this.generation++;
        this.set(offline);
      }
    });
    const changed = rpc.onNotification("plugin/changed", () => {
      if (this.state.phase === "applying") return;
      const outdated = this.state.phase === "planning" || this.state.phase === "review";
      void this.refresh(outdated ? failure("分身功能已在其他位置变更，请重新查看影响范围。") : undefined);
    });
    void this.refresh();
    return () => {
      this.generation++;
      changed();
      connection();
    };
  };

  private async read() {
    const rpc = this.rpc;
    if (!rpc || !rpc.getSnapshot().connected) throw new Error("offline");
    const [list, first] = await Promise.all([rpc.call("plugin.list", {}), readFeatureCenterSnapshot(rpc)]);
    // An explicit withdrawal can invalidate every pending read before its replacement starts.
    const snapshot = first ?? (!needsBotSnapshot() && rpc.getSnapshot().connected ? await readFeatureCenterSnapshot(rpc) : null);
    if (!snapshot || !Array.isArray(list?.plugins)) throw new Error("offline");
    return { plugins: list.plugins, snapshot };
  }

  refresh = async (notice?: FeatureSessionState["notice"]) => {
    if (this.state.phase === "applying") return;
    const generation = ++this.generation;
    this.set({ ...this.state, phase: "loading", review: undefined, notice });
    try {
      const { plugins } = await this.read();
      if (generation === this.generation) this.set({ phase: "ready", plugins, notice });
    } catch {
      if (generation === this.generation) this.set(offline);
    }
  };

  preview = async (title: string, changes: PluginSwitchParams["changes"]) => {
    if (!this.rpc || this.state.phase !== "ready" || !changes.length) return;
    const generation = ++this.generation;
    this.set({ ...this.state, phase: "planning", notice: undefined });
    const request: PluginSwitchParams = { mode: "bot", changes };
    try {
      const plan = await this.rpc.call("plugin.planSwitch", request);
      if (generation !== this.generation) return;
      if (plan?.mode !== "bot" || ![plan.steps, plan.warnings, plan.blockers, plan.impacts].every(Array.isArray)) {
        throw new Error("invalid plan");
      }
      this.set({ ...this.state, phase: "review", review: { plan, request, title } });
    } catch {
      if (generation === this.generation) this.set({
        ...this.state, phase: "ready", notice: failure("无法预览变更。请重试，或在高级分身插件中逐项管理。"),
      });
    }
  };

  cancel = () => {
    if (this.state.phase !== "review" && this.state.phase !== "planning") return;
    this.generation++;
    this.set({ plugins: this.state.plugins, phase: "ready" });
  };

  confirm = async () => {
    const { review, phase } = this.state;
    if (!this.rpc || !review || phase !== "review" || !planCanApply(review.plan)) return;
    const generation = ++this.generation;
    this.set({ ...this.state, phase: "applying" });
    const { request, plan } = review;
    let acknowledged = false;
    try {
      await this.rpc.call("plugin.applySwitch", { ...request, key: plan.key });
      acknowledged = true;
    } catch {
      // A lost response can follow a successful write. Always read back before reporting the result.
    }
    if (generation !== this.generation) return;
    try {
      const { plugins, snapshot } = await this.read();
      if (generation !== this.generation) return;
      const changed = plan.steps.filter(step => {
        const plugin = plugins.find(p => p.id === step.id);
        const mounted = mountedInBot(step.id, snapshot);
        return !plugin || configuredForBot(plugin) !== step.enabled ||
          (step.enabled && plugin.status !== "active") || (mounted !== undefined && mounted !== step.enabled);
      });
      const notice = !acknowledged ? failure("变更未获确认。已重新读取分身状态，请核对后重试。")
        : changed.length ? failure("以下功能尚未生效，已显示最新状态。" + changed.map(step => step.name).join("、"))
        : { text: `已更新 ${plan.steps.length} 项分身功能。`, error: false };
      this.set({ phase: "ready", plugins, notice });
    } catch {
      if (generation === this.generation) this.set({
        ...offline, notice: failure("连接中断，无法确认变更是否生效。请刷新后再操作。"),
      });
    }
  };
}
