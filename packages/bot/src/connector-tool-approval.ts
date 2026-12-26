import type { Context } from "@deepseek-ai/cordis";
import { createHash, randomUUID } from "node:crypto";
import { redactSensitiveText, type PendingBotApproval } from "@qianji/protocol";
import type { ToolCall, ToolDecision, ToolEnv } from "@qianji/tools";
import type { BotStateStore } from "./store.ts";
import type { BotPluginDirectory } from "./host-ports.ts";
import { untilUnmount } from "./bot-features.ts";
import { oauthGrantIdentity } from "./mcp-oauth-store.ts";
import { resolvePluginConnectorIdForTool } from "./connectors/plugin-identity.ts";
import { nativeVaultKey } from "./connectors/oauth-profiles.ts";

// Only this live, reviewed call may re-enter Tools.execute. No grant is attached to the session.
const tickets = new WeakMap<PendingBotApproval, () => Promise<string>>();
const replay = new WeakMap<ToolCall, () => Promise<boolean>>();
const stale = "原工具、账号或请求已变更，请拒绝此项后重新发起";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function isLocalShell(item: PendingBotApproval) {
  return item.kind === "shell" && !item.commandSignature?.startsWith("connector://");
}

export async function runApprovedTool(item: PendingBotApproval) {
  const run = tickets.get(item);
  if (!run || item.expiresAt <= Date.now()) throw new Error(stale);
  tickets.delete(item);
  return run();
}

export async function checkConnectorTool(
  ctx: Context, store: BotStateStore, manager: BotPluginDirectory | undefined, call: ToolCall, env: ToolEnv,
): Promise<ToolDecision | undefined> {
  const def = ctx.tools.get(call.name);
  const svc = ctx.get("connectors");
  const server = def?.group?.startsWith("mcp_") ? def.group.slice(4) : undefined;
  const app = def && (resolvePluginConnectorIdForTool(def, manager, svc) ?? server?.replace(/^preset-mcp-/, ""));
  const verify = replay.get(call);
  if (verify) {
    replay.delete(call);
    return await verify() ? { allow: true } : { deny: true, reason: stale };
  }
  if (!def || !app) return;
  const st = await store.ensureLoaded();
  const config = () => st.connectorConfigs?.appPolicies?.[app] ??
    (server ? st.connectorConfigs?.appPolicies?.[server] : undefined);
  const policy = config();
  const reg = svc?.get(app);
  if (policy?.connected === false || (policy?.authKind === "plugin" &&
    (!store.isAppPolicyConnectedSync(app, def.pluginId) || (reg && reg.pluginId !== def.pluginId)))) {
    return { deny: true, reason: "此连接器已断开或配置已变更，请重新连接" };
  }
  if (!policy && !server) return;
  const override = policy?.actionPermissions?.[call.name];
  const tier = policy?.policy ?? "read-only-auto";
  if (!["always-ask", "low-risk-auto", "read-only-auto", "strict-read-only"].includes(tier) ||
      (override !== undefined && !["allow", "ask", "deny"].includes(override)) ||
      override === "deny" || (tier === "strict-read-only" && !def.readOnly)) {
    return { deny: true, reason: "连接器「" + app + "」权限策略已禁用操作 " + call.name };
  }
  if (override === "allow" && tier !== "always-ask") return { allow: true };
  const ask = override === "ask" || tier === "always-ask" || !def.readOnly;
  if (!ask) return { allow: true };
  const { sessionId, cwd } = env;
  const { name } = call;
  const data = JSON.stringify(call.args);
  if (Buffer.byteLength(data) > 8192) return { deny: true, reason: "请求参数太长，请拆分后分别审批" };
  const fingerprint = () => {
    const current = config();
    return hash([current?.connected, current?.connectedAt, current?.accountLabel, current?.authKind,
      current?.policy, current?.actionPermissions?.[name], current?.pluginBinding,
      server && st.connectorConfigs?.mcpServers?.find(s => s.id === server),
      def.pluginId && manager?.getCandidate(def.pluginId)?.publicConfig]);
  };
  async function identity(signal: AbortSignal) {
    const key = server ?? (reg?.nativeOAuth ? nativeVaultKey(reg.id) : undefined);
    const record = key ? await ctx.botConnectorRuntime.mcpOAuthStore.load(key) : undefined;
    const limit = AbortSignal.any([signal, AbortSignal.timeout(15_000), ...(reg ? [reg.signal] : [])]);
    const status = reg?.status ? await untilUnmount(limit, Promise.resolve(reg.status(limit))) : undefined;
    if (status && (!status.connected || status.error || (policy?.accountLabel && status.accountLabel &&
        status.accountLabel !== policy.accountLabel))) throw new Error(stale);
    return hash([record && oauthGrantIdentity(record), status?.accountLabel]);
  }
  const expected = fingerprint();
  const account = await identity(env.signal);
  const valid = () => store.isBotSession(sessionId) && ctx.tools.get(name) === def && svc?.get(app) === reg &&
    !reg?.signal.aborted && fingerprint() === expected;
  if (!valid()) return { deny: true, reason: stale };
  const approval = await store.enqueueApproval({
    kind: "connector-tool", title: "允许「" + app + "」执行操作 " + name,
    commandSignature: "connector://" + app + "/" + name + "#" + randomUUID().slice(0, 8),
    recipient: policy?.accountLabel || app, summary: "一次性工具调用，重启后需要重新申请",
    draftBody: redactSensitiveText(JSON.stringify(JSON.parse(data), (key, value) =>
      /password|secret|token|authorization|cookie|api[_-]?key/i.test(key) ? "[已隐藏]" : value, 2)),
    sessionId,
  }, undefined, undefined, env.signal);
  const reviewed = hash(approval);
  tickets.set(approval, async () => {
    if (!valid() || hash(approval) !== reviewed) throw new Error(stale);
    const exact = { id: randomUUID(), name, args: JSON.parse(data) };
    const signal = AbortSignal.any([AbortSignal.timeout(120_000), ...(reg ? [reg.signal] : [])]);
    replay.set(exact, async () => await identity(signal) === account && valid() &&
      approval.expiresAt > Date.now() && st.pendingApprovals.includes(approval) &&
      exact.name === name && JSON.stringify(exact.args) === data);
    const result = await untilUnmount(signal, ctx.tools.execute(exact, { sessionId, cwd, signal }));
    if (result.isError || replay.has(exact)) throw new Error("连接器未确认执行成功，请先查验结果，拒绝此项后重新发起");
    return "连接器工具已执行 " + name;
  });
  return { deny: true, reason: "连接器操作等待用户在「批准」面板确认，审批号 " + approval.id };
}
