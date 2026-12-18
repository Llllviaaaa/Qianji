import type { Context } from "@deepseek-ai/cordis";
import { BOT_FEATURE_IDS } from "@qianji/protocol";
import type { ScheduledRun } from "@qianji/schedule";
import { featureTools, REMOTE_GUI, untilUnmount, type BotFeature } from "./bot-features.ts";
import {
  registerBotFeedRpc, registerBotIdeasRpc, registerBotGoalsRpc, registerBotSpacesRpc, registerBotPatrolRpc,
} from "./bot-discovery-rpc.ts";
import { registerBotInbox } from "./bot-inbox.ts";
import { registerBotLiveView } from "./bot-live-view.ts";
import { registerBotFilesRpc } from "./bot-files-rpc.ts";
import { registerBotMemory, registerBotSoul } from "./bot-personalization.ts";
import type { BotHarnessHost } from "./harness/bot-harness.ts";
import { ProactivePulseEngine } from "./harness/bot-proactive-pulse.ts";
import { reflectOnSettledTurn } from "./harness/bot-reflection.ts";
import { BOT_NATIVE_TOOL_SCHEMAS, executeBotNativeTool, LOCAL_COMPUTER_NATIVE_TOOL_NAMES } from "./harness/bot-tools.ts";
import { REMOTE_BOX_NATIVE_TOOL_NAMES } from "./harness/bot-computer-native-tools.ts";
import type { BotStateStore } from "./store.ts";

interface BotFeatureRuntime {
  store: BotStateStore;
  harnessHost: BotHarnessHost;
  notifyUpdated(reason: string, extra?: Record<string, unknown>): void;
}

declare module "@deepseek-ai/cordis" {
  interface Context {
    botFeatureRuntime: BotFeatureRuntime;
  }
}

type Register = (ctx: Context, runtime: BotFeatureRuntime, signal: AbortSignal) => void;

function mountFeature(ctx: Context, key: BotFeature, register: Register): void {
  const runtime = ctx.botFeatureRuntime;
  const { store, harnessHost, notifyUpdated } = runtime;
  const controller = new AbortController();
  const { signal } = controller;
  const pluginId = BOT_FEATURE_IDS[key];
  ctx.effect(() => () => {
    controller.abort();
    notifyUpdated("feature-unmounted", { pluginId });
  });
  for (const schema of BOT_NATIVE_TOOL_SCHEMAS) {
    if (featureTools.get(schema.name) !== key) continue;
    const addTool = (lifetime: AbortSignal) => ctx.tools.register({
      ...schema,
      ...(schema.name === "computer_use" && { [REMOTE_GUI]: true }),
      pluginId,
      parameters: { ...schema.parameters, type: "object" },
      execute: async (args, env) => {
        lifetime.throwIfAborted();
        env.signal.throwIfAborted();
        if (!store.isBotSession(env.sessionId)) throw new Error("仅 Bot 会话可调用该工具");
        if (LOCAL_COMPUTER_NATIVE_TOOL_NAMES.has(schema.name) && store.computer.localExec.getPermission() === "never") {
          throw new Error("已关闭本机电脑访问");
        }
        if (REMOTE_BOX_NATIVE_TOOL_NAMES.has(schema.name) && !store.isRemoteBoxEnabled) {
          throw new Error("远程电脑未启用");
        }
        const callEnv = { ...env, signal: AbortSignal.any([env.signal, lifetime]) };
        const runtime = schema.name === "computer_use"
          ? { llm: ctx.get("llm"), model: (await ctx.sessions.get(env.sessionId))?.state().model }
          : undefined;
        callEnv.signal.throwIfAborted();
        const output = await untilUnmount(lifetime, executeBotNativeTool(schema.name, args, callEnv, harnessHost, runtime));
        lifetime.throwIfAborted();
        return output;
      },
    });
    if (schema.name !== "bot_watch_process") {
      addTool(signal);
      continue;
    }
    // The process tool needs both the patrol and process sensor, in either mount order.
    ctx.effect(() => store.connectorsHub.native.observe((connector, owner) => {
      if (connector !== "processes" || signal.aborted) return;
      const lifetime = AbortSignal.any([signal, owner]);
      const unregister = addTool(lifetime);
      lifetime.addEventListener("abort", () => unregister(), { once: true });
    }));
  }
  register(ctx, runtime, signal);
  store.features.mount(key, signal);
  notifyUpdated("feature-mounted", { pluginId });
}

function defineFeature(key: Exclude<BotFeature, "schedule" | "memory">, name: string, description: string, register: Register) {
  const id = BOT_FEATURE_IDS[key];
  const plugin = {
    name: id,
    inject: ["botFeatureRuntime", "tools", "rpc", ...(key === "liveView" ? ["sessions"] : [])],
    apply: (ctx: Context) => mountFeature(ctx, key, register),
  };
  return { id, name, description, plugin };
}

function startPatrol(ctx: Context, { store, harnessHost }: BotFeatureRuntime, signal: AbortSignal): void {
  const engine = new ProactivePulseEngine({
    ctx, signal, features: store.features,
    connectors: store.connectorsHub.native,
    get botWorkspaceDir() {
      return store.botWorkspaceDir;
    },
    ensureLoaded: () => store.ensureLoaded(),
    readMemory: () => store.readMemory(),
    persist: () => store.persist(),
    collectDelta: async (nowMs) => {
      const base = await store.collectConnectorDelta(nowMs, signal);
      const st = await store.ensureLoaded();
      signal.throwIfAborted();
      if (!store.features.active("feed")) return base;
      const feedSignal = AbortSignal.any([signal, store.features.require("feed")]);
      const deadline = AbortSignal.timeout(10_000);
      const sources = (ctx.get("connectors")?.list() ?? []).filter(reg => reg.patrol);
      const publish: Array<() => Promise<void>> = [];
      let next = 0;
      async function collect(index: number) {
        const reg = sources[index];
        const pol = st.connectorConfigs?.appPolicies?.[reg.id];
        const owner = AbortSignal.any([feedSignal, reg.signal]);
        const allowed = () => !owner.aborted && !!pol?.connected && pol.backgroundSync !== false &&
          st.connectorConfigs?.appPolicies?.[reg.id] === pol && store.isAppPolicyConnectedSync(reg.id, reg.pluginId);
        if (!reg.patrol || !allowed()) return;
        const active = AbortSignal.any([owner, deadline, AbortSignal.timeout(5000)]);
        const items = await untilUnmount(active, Promise.resolve().then(() => {
          active.throwIfAborted();
          return reg.patrol?.(active) ?? [];
        })).catch(() => []);
        if (active.aborted || !Array.isArray(items)) return;
        // The query timer must not cancel a successful result queued behind a slower plugin.
        publish[index] = async () => {
          for (const item of items.slice(0, 20)) {
            if (!allowed()) return;
            if (typeof item?.title !== "string" || typeof item.summary !== "string") continue;
            try { await store.createFeedItem(item.title, item.summary, item.seedPrompt, owner); }
            catch (error) { if (!owner.aborted) throw error; }
          }
        };
      }
      await Promise.all(Array.from({ length: Math.min(4, sources.length) }, async () => {
        while (next < sources.length && !feedSignal.aborted && !deadline.aborted) await collect(next++);
      }));
      signal.throwIfAborted();
      for (const commit of publish) await commit?.();
      signal.throwIfAborted();
      return base;
    },
    stageOutboundDraft: async (input, owner) => {
      signal.throwIfAborted();
      const staged = await harnessHost.stageOutboundApproval(input, owner ? AbortSignal.any([owner, signal]) : signal);
      return staged.id;
    },
  });
  registerBotPatrolRpc(ctx, store, engine);
  ctx.effect(() => {
    engine.start();
    return () => engine.stop();
  });
}

export const botFeaturePlugins = [
  defineFeature("inbox", "本地收件箱", "合并显示已连接应用同步的消息。停用后停止收录并保留历史和各应用的授权。",
    (ctx, { store, notifyUpdated }, signal) => registerBotInbox(ctx, store, notifyUpdated, signal)),
  defineFeature("liveView", "实时查看", "查看远程桌面、截图和接管界面，提供旧版浏览器预览与诊断。停用后保留远程执行配置和本机审批。",
    (ctx, { store, notifyUpdated }, signal) => registerBotLiveView(ctx, store, notifyUpdated, signal)),
  defineFeature("soul", "分身设定", "编辑 SOUL.md 并在对话中使用自定义分身设定。停用后保留原文件。",
    (ctx, { store, notifyUpdated }, signal) => registerBotSoul(ctx, store, notifyUpdated, signal)),
  defineFeature("files", "文件与附件", "管理分身文件库、会话附件、文件卡片、预览和本机与远程电脑间的文件传输。",
    (ctx, { store }, signal) => registerBotFilesRpc(ctx, store, signal)),
  defineFeature("patrol", "主动巡检", "按设定间隔或手动检查已连接应用、日程和进程，汇报变化并准备待批准的草稿。", startPatrol),
  defineFeature("feed", "动态简报", "生成和管理个性化简报，支持编辑偏好和对话中发布动态。",
    (ctx, { store, notifyUpdated }) => registerBotFeedRpc(ctx, store, notifyUpdated)),
  defineFeature("ideas", "点子发现", "生成、反馈和启动个性化点子方案。涉及空间、目标或定时任务时需要相应插件。",
    (ctx, { store, notifyUpdated }) => registerBotIdeasRpc(ctx, store, notifyUpdated)),
  defineFeature("goals", "目标跟进", "创建和维护目标、子目标、进展记录与视图偏好。",
    (ctx, { store, notifyUpdated }) => registerBotGoalsRpc(ctx, store, notifyUpdated)),
  defineFeature("spaces", "常驻空间", "创建和管理长期跟进的主题空间。",
    (ctx, { store, notifyUpdated }) => registerBotSpacesRpc(ctx, store, notifyUpdated)),
  defineFeature("reflection", "对话复盘", "完成对话后自动提炼摘要、偏好和已启用业务的跟进建议。",
    (ctx, { harnessHost, store }, signal) => {
      harnessHost.reflect = (input) => reflectOnSettledTurn({ ...input, features: store.features, signal });
      ctx.effect(() => () => { harnessHost.reflect = undefined; });
    }),
];

export function mountBotMemory(ctx: Context): void {
  mountFeature(ctx, "memory", (inner, { store, notifyUpdated }, signal) => registerBotMemory(inner, store, notifyUpdated, signal));
}

/** Keep the Bot bridge and its tool on the same lifetime as the independent scheduler service. */
export function mountBotSchedule(ctx: Context): void {
  mountFeature(ctx, "schedule", (inner, { store, notifyUpdated }, signal) => {
    inner.on("schedule/run", (run: ScheduledRun) => {
      const task = inner.get("schedule")?.list().find((t) => t.id === run.taskId);
      const scope = run.scope ?? task?.scope;
      void store.enterBot(run.botId ?? task?.botId, () => {
        if (run.sessionId && (store.isPrimaryAgentHost || scope === "bot")) store.registerBotSession(run.sessionId);
        return store.recordScheduledRun(run, run.cwd ?? task?.cwd, scope);
      })?.then((bridged) => {
        if (bridged && !signal.aborted) {
          notifyUpdated("scheduled-run", { runId: run.id, taskId: run.taskId, status: run.status, sessionId: run.sessionId });
        }
      }).catch(() => undefined);
    });
  });
}
