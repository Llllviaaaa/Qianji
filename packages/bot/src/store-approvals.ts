/**
 * Bot approval queue, deduplication, session-grant execution, and history hygiene.
 */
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
    const key =
      isLocalGateSignature(item.commandSignature) && item.sessionId
        ? `local-session::${item.sessionId}`
        : `${item.kind ?? "shell"}::${item.commandSignature}::${item.sessionId ?? ""}`;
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

export function enqueueBotApprovalRecord(
  st: PersistedBotState,
  pendingCommands: Map<string, string>,
  entry: Omit<PendingBotApproval, "id" | "createdAt" | "expiresAt">,
  rawCommand?: string,
  ttlMs = 86_400_000 * 3,
): PendingBotApproval {
  const now = Date.now();
  const isLocal = isLocalGateSignature(entry.commandSignature);
  const existingIdx = st.pendingApprovals.findIndex((item) => {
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
      item.commandSignature === entry.commandSignature &&
      (item.sessionId ?? "") === (entry.sessionId ?? "")
    );
  });

  if (existingIdx >= 0) {
    const prev = st.pendingApprovals[existingIdx];
    if (prev !== undefined) {
      const updated: PendingBotApproval = {
        ...prev,
        ...entry,
        id: prev.id,
        createdAt: now,
        expiresAt: now + ttlMs,
      };
      st.pendingApprovals[existingIdx] = updated;
      if (rawCommand) pendingCommands.set(updated.id, rawCommand);
      return updated;
    }
  }

  const created: PendingBotApproval = {
    id: `apr-${randomUUID().slice(0, 8)}`,
    createdAt: now,
    expiresAt: now + ttlMs,
    ...entry,
  };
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
  const idx = st.pendingApprovals.findIndex((item) => item.id === id);
  const found = idx >= 0 ? st.pendingApprovals[idx] : undefined;
  if (!found) throw new Error("该请求已处理或已失效，请刷新审核列表");
  const title = found.title || "外部操作请求";
  const isLocal = isLocalGateSignature(found?.commandSignature);
  const sessionId = found?.sessionId;
  let summary = decision === "approved" ? "已批准，等待执行回执" : "已拒绝";
  let continuation: LocalApprovalContinuation | undefined;
  let outputPreview = "";

  if (
    decision === "approved" &&
    found &&
    executeOutbound &&
    (found.kind === "send-email" ||
      found.kind === "send-telegram" ||
      found.kind === "send-feishu" ||
      found.kind === "send-slack" ||
      found.kind === "github-comment" ||
      found.kind === "notion-page" ||
      found.kind === "trigger-webhook")
  ) {
    summary = await executeOutbound(found);
  }

  if (idx >= 0) st.pendingApprovals.splice(idx, 1);

  if (sessionId && (isLocal || found?.kind === "shell")) {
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
    timeLabel: decision === "approved" ? "已批准" : "已拒绝",
    resolvedAt: Date.now(),
  };
  st.recentApprovals.unshift(resolved);
  st.recentApprovals = st.recentApprovals.slice(0, 50);
  appendActivityRecord(st, {
    title: decision === "approved" ? `已批准：${title}` : `已拒绝：${title}`,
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
): ResolvedBotApproval[] {
  const matched = st.pendingApprovals.filter(
    (item) => item.sessionId === sessionId && (isLocalGateSignature(item.commandSignature) || item.kind === "shell"),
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
