import type { Context } from "@deepseek-ai/cordis";
import { ErrorCode } from "@qianji/protocol";
import { asObject, RpcError } from "@qianji/rpc";
import { GitHubReader, GitHubReadError, localGh } from "./github.ts";
import { Inbox } from "./inbox.ts";
import { InboxInputError, WATCH_RPC } from "./shared.ts";

export const name = "pr-watch";
export const inject = ["rpc", "hostInfo"];

async function publicResult<T>(task: Promise<T>) {
  try {
    return await task;
  } catch (error) {
    if (error instanceof InboxInputError) throw new RpcError(ErrorCode.InvalidParams, error.message);
    if (error instanceof GitHubReadError) throw new RpcError(ErrorCode.ProviderError, error.message);
    throw new RpcError(ErrorCode.InternalError, "无法更新 PR 收件箱。请检查本地存储后重试。");
  }
}

export function apply(ctx: Context) {
  const reader = new GitHubReader(localGh(ctx.hostInfo.dataDir));
  const inbox = new Inbox(ctx.hostInfo.dataDir, (key, signal) => reader.observe(key, signal));
  const lifetime = new AbortController();
  ctx.effect(() => ctx.rpc.method(WATCH_RPC.list, () => inbox.list()), WATCH_RPC.list);
  ctx.effect(() => ctx.rpc.method(WATCH_RPC.mine, () => publicResult(reader.mine(lifetime.signal))), WATCH_RPC.mine);
  ctx.effect(() => ctx.rpc.method(WATCH_RPC.requested, () => publicResult(reader.mine(lifetime.signal, true))), WATCH_RPC.requested);
  ctx.effect(() => ctx.rpc.method(WATCH_RPC.action, async raw => {
    const params = asObject(raw);
    await publicResult(inbox.action(params.action, params.key, params.sha));
    return {};
  }), WATCH_RPC.action);
  ctx.effect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        await inbox.poll();
      } catch {
        ctx.logger(name).warn("无法保存 PR 跟进状态，请检查数据目录。");
      } finally {
        if (!lifetime.signal.aborted) timer = setTimeout(poll, 300_000);
      }
    };
    timer = setTimeout(poll, 5000);
    return () => {
      clearTimeout(timer);
      lifetime.abort();
      inbox.dispose();
    };
  }, "pr-watch: local polling");
}

export default { name, inject, apply };
