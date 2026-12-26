/**
 * Bot approval queue, deduplication, session-grant execution, and history hygiene.
 */
import { isLocalShell, runApprovedTool } from "./connector-tool-approval.ts";
import { createHash, randomUUID } from "node:crypto";
import type { PendingBotApproval, ResolvedBotApproval } from "@qianji/protocol";
import type { VirtualComputerManager } from "./computer/manager.ts";
import type { PersistedBotState } from "./defaults.ts";
import { appendActivityRecord } from "./store-discovery.ts";
import { executeApprovedShellCommand } from "./workspace-scanner.ts";

const LOCAL_GATE_PREFIXES = [
  "local_exec://",
  "local_read://",
  "local_write://",
  "local_tool://",
  "local_gui://",
  "copy_to_box://",
  "copy_from_box://",
] as const;

const EXPLICIT_USER_APPROVAL_RE =
  /^\s*(?:批准|批准执行|批准并执行|批准安装|同意|同意执行|同意安装|允许|允许执行|确认执行|确认批准|我批准了|可以执行|好[的呀]?[，,\s]*(?:批准|执行|安装|开始)|approve|approved|allow|yes)\s*[!！。.~～]*$/i;

export interface LocalApprovalContinuation {
  readonly sessionId: string;
  readonly title: string;
  readonly command?: string;
  readonly exitCode?: number;
  readonly output?: string;
}

export function isLocalGateSignature(commandSignature: string | undefined): boolean {
  if (!commandSignature) return false;
  return LOCAL_GATE_PREFIXES.some((prefix) => commandSignature.startsWith(prefix));
}

export function isExplicitUserApprovalReply(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed.length > 48) return false;
  return EXPLICIT_USER_APPROVAL_RE.test(trimmed);
}

export function sanitizeApprovalHistory(st: PersistedBotState): void {
  const seenPending = new Set<string>();
  const cleanPending: PendingBotApproval[] = [];
  for (const item of st.pendingApprovals ?? []) {
    const key = item.connectorBinding ? "delivery::" + item.id :
      isLocalGateSignature(item.commandSignature) && item.sessionId
        ? `local-session::${item.sessionId}`
        : `${item.kind ?? "shell"}::${item.connectorSource ?? ""}::${item.commandSignature}::${item.sessionId ?? ""}`;
    if (seenPending.has(key)) continue;
    seenPending.add(key);
    cleanPending.push(item);
  }
  st.pendingApprovals = cleanPending;

  const seenExpiredTitles = new Set<string>();
  const cleanRecent: ResolvedBotApproval[] = [];
  for (const rec of st.recentApprovals ?? []) {
    if (rec.timeLabel === "已失效") {
      if (seenExpiredTitles.has(rec.title)) continue;
      seenExpiredTitles.add(rec.title);
    }
    cleanRecent.push(rec);
  }
  st.recentApprovals = cleanRecent.slice(0, 50);
}

// The queue can change while a provider sends. Protect only the exact draft being delivered.
const sending = new WeakSet<PendingBotApproval>();
const uncertain = "外发结果尚未确认。请先核对发送记录，如需重发，请关闭本项后重新申请。";

function expired(item: PendingBotApproval): boolean {
  return !Number.isFinite(item.expiresAt) || item.expiresAt <= Date.now();
}

export function enqueueBotApprovalRecord(
  st: PersistedBotState,
  pendingCommands: Map<string, string>,
  entry: Omit<PendingBotApproval, "id" | "createdAt" | "expiresAt">,
  rawCommand?: string,
  ttlMs = 86_400_000 * 3,
  sign?: (approval: PendingBotApproval) => string,
): PendingBotApproval {
  if (rawCommand && (entry.kind ?? "shell") !== "shell") {
    throw new Error("外发审批不能附带命令，请分开申请");
  }
  const now = Date.now();
  const isLocal = isLocalGateSignature(entry.commandSignature);
  if (sign) {
    // Check every matching draft, including those left by an older version.
    // Expiry ends permission to send, but cannot prove that delivery failed.
    let queued: PendingBotApproval | undefined;
    for (const item of st.pendingApprovals) {
      if (!item.connectorBinding || item.kind !== entry.kind) continue;
      const candidate = { ...entry, id: item.id, createdAt: item.createdAt, expiresAt: item.expiresAt };
      if (item.connectorBinding !== sign(candidate) || item.connectorBinding !== sign(item)) continue;
      if (sending.has(item)) throw new Error("相同草稿正在发送，请等待回执，不可重复申请");
      if (item.deliveryStartedAt !== undefined) throw new Error(uncertain);
      if (item.expiresAt > now) queued ??= item;
    }
    if (queued) return queued;
  }
  const existingIdx = sign ? -1 : st.pendingApprovals.findIndex((item) => {
    if (sending.has(item)) return false;
    if (item.connectorBinding) return false;
    if (
      isLocal &&
      entry.sessionId &&
      item.sessionId === entry.sessionId &&
      isLocalGateSignature(item.commandSignature)
    ) {
      return true;
    }
    return (
      (item.kind ?? "shell") === (entry.kind ?? "shell") &&
      item.connectorSource === entry.connectorSource &&
      item.commandSignature === entry.commandSignature &&
      (item.sessionId ?? "") === (entry.sessionId ?? "")
    );
  });

  if (existingIdx >= 0) {
    const prev = st.pendingApprovals[existingIdx];
    if (prev !== undefined) {
      // One card per local session, but a click on a stale card must never
      // approve its replacement or carry an old command over to a read.
      const replace = expired(prev) || prev.commandSignature !== entry.commandSignature ||
        prev.title !== entry.title || prev.summary !== entry.summary || rawCommand !== pendingCommands.get(prev.id);
      const updated: PendingBotApproval = {
        ...entry,
        id: replace ? "apr-" + randomUUID().slice(0, 8) : prev.id,
        createdAt: now,
        expiresAt: now + ttlMs,
      };
      st.pendingApprovals[existingIdx] = updated;
      if (replace) pendingCommands.delete(prev.id);
      if (rawCommand) pendingCommands.set(updated.id, rawCommand);
      return updated;
    }
  }

  const created: PendingBotApproval = {
    ...entry,
    id: `apr-${sign ? randomUUID() : randomUUID().slice(0, 8)}`,
    createdAt: now,
    expiresAt: now + ttlMs,
  };
  if (sign) created.connectorBinding = sign(created);
  if (rawCommand) pendingCommands.set(created.id, rawCommand);
  st.pendingApprovals.unshift(created);
  return created;
}

export function retireBotApprovalsRecord(
  st: PersistedBotState,
  ids: readonly string[],
  reason: string,
  pendingCommands: Map<string, string>,
): boolean {
  if (ids.length === 0) return false;
  const idSet = new Set(ids);
  const retired = st.pendingApprovals.filter((item) => idSet.has(item.id));
  if (retired.length === 0) return false;
  st.pendingApprovals = st.pendingApprovals.filter((item) => !idSet.has(item.id));
  const now = Date.now();
  for (const item of retired) {
    pendingCommands.delete(item.id);
    st.recentApprovals = st.recentApprovals.filter(
      (rec) => !(rec.timeLabel === "已失效" && rec.title === item.title),
    );
    st.recentApprovals.unshift({
      id: item.id,
      title: item.title,
      summary: reason,
      decision: "denied",
      timeLabel: "已失效",
      resolvedAt: now,
    });
  }
  st.recentApprovals = st.recentApprovals.slice(0, 50);
  return true;
}

const ACTIONS = {
  "connector-tool": "连接器工具",
  "send-email": "发送邮件", "send-telegram": "Telegram 消息", "send-feishu": "飞书消息",
  "send-slack": "Slack 消息", "github-comment": "GitHub 评论", "notion-page": "Notion 页面",
  "trigger-webhook": "Webhook 请求", shell: "命令执行",
};

export function approvalSourceLabel(item: PendingBotApproval): string {
  const local = LOCAL_GATE_PREFIXES.find((prefix) => item.commandSignature?.startsWith(prefix));
  const action = local ? {
    "local_exec://": "本机命令", "local_read://": "本机读取", "local_write://": "本机写入",
    "local_tool://": "本机工具", "local_gui://": "本机界面操作",
    "copy_to_box://": "复制到远程电脑", "copy_from_box://": "复制到本机",
  }[local] : ACTIONS[item.kind ?? "shell"];
  const source = item.sessionId
    ? "会话 #" + createHash("sha256").update(item.sessionId).digest("hex").slice(0, 8)
    : "来源未记录";
  return action + " · " + source;
}

export async function resolveBotApprovalRecord(params: {
  st: PersistedBotState;
  id: string;
  decision: "approved" | "denied";
  rawCmd: string | undefined;
  botWorkspaceDir: string;
  pendingCommands?: Map<string, string>;
  computer?: VirtualComputerManager;
  executeOutbound?: (approval: PendingBotApproval) => Promise<string>;
}): Promise<{ resolved: ResolvedBotApproval; continuation?: LocalApprovalContinuation }> {
  const { st, id, decision, rawCmd, botWorkspaceDir, pendingCommands, computer, executeOutbound } = params;
  const found = st.pendingApprovals.find((item) => item.id === id);
  if (!found) throw new Error("该请求已处理或已失效，请刷新审核列表");
  if (sending.has(found)) throw new Error("该请求正在发送，请勿重复处理");
  if (decision === "approved" && found.commandSignature?.startsWith("connector://") && found.kind !== "connector-tool") {
    throw new Error("旧连接器请求需要拒绝后重新发起");
  }
  if (decision === "approved" && rawCmd && (found.kind ?? "shell") !== "shell") {
    throw new Error("外发审批不能附带命令，请拒绝此请求并分开申请");
  }
  const unconfirmed = found.deliveryStartedAt !== undefined;
  if (decision === "approved" && unconfirmed) throw new Error(uncertain);
  if (decision === "approved" && expired(found)) throw new Error("审批已过期，请拒绝后重新申请");
  const title = found.title || "外部操作请求";
  const isLocal = isLocalGateSignature(found?.commandSignature);
  const sessionId = found?.sessionId;
  let summary = decision === "approved" ? "已批准，等待执行回执" : unconfirmed ? "已关闭，外发结果仍需核对" : "已拒绝";
  let continuation: LocalApprovalContinuation | undefined;
  let outputPreview = "";

  if (decision === "approved" && found.kind === "connector-tool") {
    sending.add(found);
    try { summary = await runApprovedTool(found); }
    finally { sending.delete(found); }
  } else if (
    decision === "approved" &&
    (found.kind === "send-email" ||
      found.kind === "send-telegram" ||
      found.kind === "send-feishu" ||
      found.kind === "send-slack" ||
      found.kind === "github-comment" ||
      found.kind === "notion-page" ||
      found.kind === "trigger-webhook")
  ) {
    if (!executeOutbound) throw new Error("外发服务不可用，未发送");
    sending.add(found);
    try {
      summary = await executeOutbound(found);
    } catch (error) {
      if (found.deliveryStartedAt !== undefined) throw new Error(uncertain, { cause: error });
      throw error;
    } finally {
      sending.delete(found);
    }
  }

  const idx = st.pendingApprovals.indexOf(found);
  if (idx >= 0) st.pendingApprovals.splice(idx, 1);

  if (sessionId && (isLocal || isLocalShell(found))) {
    const siblingIds = st.pendingApprovals
      .filter((item) => item.sessionId === sessionId && isLocalGateSignature(item.commandSignature))
      .map((item) => item.id);
    if (siblingIds.length > 0) {
      const siblingSet = new Set(siblingIds);
      st.pendingApprovals = st.pendingApprovals.filter((item) => !siblingSet.has(item.id));
      for (const sid of siblingIds) pendingCommands?.delete(sid);
    }
    if (decision === "approved") {
      computer?.localExec.grantSession(sessionId);
    } else {
      computer?.localExec.revokeSessionGrant(sessionId);
    }
  }

  if (decision === "approved" && rawCmd) {
    const activeBox = isLocal ? null : computer?.getActiveBox() ?? null;
    if (activeBox) {
      const res = await activeBox.exec(rawCmd, { cwd: "/workspace" });
      summary = res.exitCode === 0 ? "虚拟电脑执行完成" : "虚拟电脑执行失败，退出码 " + res.exitCode;
    } else if (computer) {
      const res = await computer.localExec.exec(rawCmd, { timeoutMs: 300_000 });
      const combined = [res.stdout, res.stderr].filter(Boolean).join("\n").trim();
      outputPreview = combined.slice(0, 120).replace(/\s+/g, " ");
      summary = res.exitCode === 0 ? "本机执行完成" : "本机执行失败，退出码 " + res.exitCode;
      if (sessionId) {
        continuation = {
          sessionId,
          title,
          command: rawCmd,
          exitCode: res.exitCode,
          output: combined.slice(0, 1800),
        };
      }
    } else {
      const execRes = await executeApprovedShellCommand(rawCmd, botWorkspaceDir);
      summary = execRes.code === 0 ? "本机工作区执行完成" : "本机工作区执行失败，退出码 " + execRes.code;
    }
  } else if (decision === "approved" && isLocal && sessionId) {
    summary = "刚刚 · 已批准本会话本机操作权限";
    continuation = { sessionId, title };
  }

  const resolved: ResolvedBotApproval = {
    id,
    title,
    summary: approvalSourceLabel(found) + " · " + summary.replace(/^刚刚\s*·\s*/, ""),
    decision,
    timeLabel: decision === "approved" ? "已批准" : unconfirmed ? "已关闭" : "已拒绝",
    resolvedAt: Date.now(),
  };
  st.recentApprovals.unshift(resolved);
  st.recentApprovals = st.recentApprovals.slice(0, 50);
  appendActivityRecord(st, {
    title: resolved.timeLabel + "：" + title,
    description: summary,
  });
  // Preserve the immediate command receipt for the calling session, never persist its output.
  const receipt = outputPreview ? { ...resolved, summary: resolved.summary + "（" + outputPreview + "）" } : resolved;
  return { resolved: receipt, ...(continuation ? { continuation } : {}) };
}

export function approvePendingSessionApprovals(
  st: PersistedBotState,
  sessionId: string,
  pendingCommands: Map<string, string>,
  computer?: VirtualComputerManager,
  allow: (item: PendingBotApproval) => boolean = () => true,
): ResolvedBotApproval[] {
  const matched = st.pendingApprovals.filter(
    (item) => !expired(item) && allow(item) && item.sessionId === sessionId && (isLocalGateSignature(item.commandSignature) || isLocalShell(item)),
  );
  if (matched.length === 0) return [];
  const matchedIds = new Set(matched.map((item) => item.id));
  st.pendingApprovals = st.pendingApprovals.filter((item) => !matchedIds.has(item.id));
  computer?.localExec.grantSession(sessionId);

  const now = Date.now();
  const resolvedList: ResolvedBotApproval[] = [];
  for (const item of matched) {
    pendingCommands.delete(item.id);
    const resolved: ResolvedBotApproval = {
      id: item.id,
      title: item.title,
      summary: approvalSourceLabel(item) + " · 用户在聊天中批准本机操作权限",
      decision: "approved",
      timeLabel: "已批准",
      resolvedAt: now,
    };
    st.recentApprovals.unshift(resolved);
    resolvedList.push(resolved);
  }
  st.recentApprovals = st.recentApprovals.slice(0, 50);
  return resolvedList;
}

export function clearBotApprovalHistoryRecord(st: PersistedBotState): number {
  const count = st.recentApprovals.length;
  st.recentApprovals = [];
  return count;
}
