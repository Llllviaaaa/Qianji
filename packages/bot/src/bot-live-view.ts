import { randomUUID } from "node:crypto";
import type { Context } from "@deepseek-ai/cordis";
import type { BotLiveViewExecDiagResult, BotLiveViewSnapshot, BotVirtualServerStatus } from "@qianji/protocol";
import { asObject, reqString } from "@qianji/rpc";
import { operationSignal, untilUnmount } from "./bot-features.ts";
import { registerBotHandoff } from "./computer/bot-computer-rpc.ts";
import { BotLiveViewController } from "./live-view.ts";
import type { BotStateStore } from "./store.ts";

export function registerBotLiveView(ctx: Context, store: BotStateStore, notify: (reason: string) => void, owner?: AbortSignal) {
  const lifetime = new AbortController();
  const signal = owner ? AbortSignal.any([owner, lifetime.signal]) : lifetime.signal;
  const view = new BotLiveViewController({
    botDir: store.botStorageDir,
    botWorkspaceDir: store.botWorkspaceDir,
    browserFactory: store.browserFactory,
    signal,
  });
  const gateway = store.computer.mountLiveView();
  store.liveView = view;
  ctx.effect(() => async () => {
    lifetime.abort();
    const closing = Promise.all([gateway.close(), view.close()]);
    if (store.liveView === view) store.clearLiveView();
    await closing;
  });
  ctx.inject(["webServer"], (inner) => {
    gateway.attachWebServer(inner.webServer);
    inner.effect(() => () => gateway.attachWebServer(undefined));
  });
  registerBotHandoff(ctx, store, notify, signal);

  async function browser(action: (server: BotVirtualServerStatus) => Promise<BotLiveViewSnapshot>) {
    signal.throwIfAborted();
    const state = await store.featureState("liveView");
    signal.throwIfAborted();
    if (state.executionNode?.enabled || state.virtualServer.mode === "remote") {
      throw new Error("请通过远程桌面查看执行节点，无法切换到本机浏览器。");
    }
    if (state.localToolPermission === "never") throw new Error("已关闭本机电脑访问");
    return untilUnmount(signal, action(state.virtualServer));
  }

  ctx.rpc.method("bot.liveView.snapshot", () => browser((vs) => view.getSnapshot(vs)));
  ctx.rpc.method("bot.liveView.navigate", (raw) =>
    browser((vs) => view.navigate(reqString(asObject(raw), "url"), vs)));
  ctx.rpc.method("bot.liveView.click", (raw) => {
    const p = asObject(raw);
    return browser((vs) => view.click(Number(p.x ?? 0), Number(p.y ?? 0), vs));
  });
  ctx.rpc.method("bot.liveView.scroll", (raw) => {
    const p = asObject(raw);
    return browser((vs) => view.scroll(Number(p.deltaX ?? 0), Number(p.deltaY ?? 0), vs));
  });
  ctx.rpc.method("bot.liveView.type", (raw) => {
    const p = asObject(raw);
    return browser((vs) => view.typeOrPress({
      ...(typeof p.text === "string" ? { text: p.text } : {}),
      ...(typeof p.key === "string" ? { key: p.key } : {}),
    }, vs));
  });

  // Run diagnostics through the same tool stack, local access gate and remote routing as conversation commands.
  ctx.rpc.method("bot.liveView.execDiag", async (raw, request): Promise<BotLiveViewExecDiagResult> => {
    signal.throwIfAborted();
    const command = reqString(asObject(raw), "command", { trim: false });
    const state = await store.featureState("liveView");
    if (state.virtualServer.mode === "remote" && !state.executionNode?.enabled) {
      throw new Error("远程执行节点不可用，诊断未执行。");
    }
    if (!state.executionNode?.enabled && (state.localToolPermission === "never" ||
      (state.localToolPermission !== "always" && !store.computer.localExec.hasSessionGrant(state.mainSessionId)))) {
      throw new Error("本机诊断需要先在会话中授权本机操作。");
    }
    const operation = operationSignal(20_000, AbortSignal.any([signal, request.signal]));
    operation.throwIfAborted();
    const output = await untilUnmount(operation, ctx.tools.execute(
      { id: "bot-diag:" + randomUUID(), name: "bash", args: { command } },
      { sessionId: state.mainSessionId, cwd: store.botWorkspaceDir, signal: operation },
    ));
    const details = output.details as Partial<BotLiveViewExecDiagResult> | undefined;
    if (typeof details?.stdout === "string" && typeof details.stderr === "string" &&
      (typeof details.exitCode === "number" || details.exitCode === null)) {
      return { stdout: details.stdout, stderr: details.stderr, exitCode: details.exitCode };
    }
    const text = output.content.flatMap((item) => item.type === "text" ? [item.text] : []).join("\n");
    return output.isError ? { stdout: "", stderr: text, exitCode: 1 } : { stdout: text, stderr: "", exitCode: 0 };
  });
}
