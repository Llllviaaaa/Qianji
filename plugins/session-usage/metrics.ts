import type { Context } from "@deepseek-ai/cordis";
import type { Message, ModelPricing, StreamChunk, ToolSchema } from "@qianji/llm";
import { estimateUsageCost, normalizePricingModelId } from "@qianji/pricing";
import type { ModelRef, SessionEvent, SessionSummary } from "@qianji/session";

export const USAGE_NAMESPACE = "qianji-session-usage";

export interface SessionUsageHostConfig {
  currency?: "CNY" | "USD";
  usdToCnyRate?: number;
  showCostInToolbar?: boolean;
  triggerMode?: "hover" | "click";
}

export interface TurnTelemetryRecord {
  v: 1;
  callUid: string;
  turn: number;
  userSeq?: number;
  assistantSeq?: number;
  turnDurationMs: number;
  llmCallDurationMs?: number;
  ttftMs?: number;
  genDurationMs?: number;
  outputTokens?: number;
}

export interface SessionUsageInspectResult {
  hasSession: boolean;
  sessionId: string | null;
  model: ModelRef | null;
  context: {
    usedTokens: number;
    contextWindow: number;
    percent: number;
    systemTokens: number;
    toolTokens: number;
    messageTokens: number;
  };
  tokens: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    reasoningTokens: number;
  };
  telemetry: {
    turnCount: number;
    activeDurationMs: number;
    isRunning: boolean;
    activeTurnStartedAt: number | null;
    avgTtftMs: number | null;
    outputTps: number | null;
    cacheHitPercent: number | null;
    costUsd: number;
    subagentCostUsd: number;
    totalCostUsd: number;
    subagentCount: number;
  };
}

export interface ActiveCallState {
  callUid: string;
  startedAt: number;
  firstTokenAt?: number;
  finishedAt?: number;
  outputTokens: number;
  systemTokens: number;
  toolTokens: number;
}

export interface ActiveRunState {
  runStartedAt: number;
  turnStartedAt?: number;
  currentTurnUserSeq?: number;
  currentCall?: ActiveCallState;
}

export interface PromptBreakdown {
  provider: string;
  model: string;
  systemTokens: number;
  toolTokens: number;
}

/** Supplemental USD-per-1M rates for coding models beyond `@qianji/pricing` defaults. */
const SUPPLEMENTAL_PRICING: Readonly<Record<string, ModelPricing>> = {
  "kimi-k3-1-pro": { input: 0.8, output: 3.2, cacheRead: 0.16 },
  "kimi-k3-pro": { input: 0.8, output: 3.2, cacheRead: 0.16 },
  "kimi-k3": { input: 0.6, output: 2.5, cacheRead: 0.15 },
  "kimi-k2-5": { input: 0.6, output: 2.5, cacheRead: 0.15 },
  "kimi-k2-turbo": { input: 0.6, output: 2.5, cacheRead: 0.15 },
  "moonshot-v1-128k": { input: 0.8, output: 2.4, cacheRead: 0.16 },
  "qwen-max": { input: 1.6, output: 6.4, cacheRead: 0.32 },
  "qwen-plus": { input: 0.4, output: 1.2, cacheRead: 0.08 },
  "qwen3-max": { input: 1.2, output: 4.8, cacheRead: 0.24 },
  "qwen3-235b": { input: 0.7, output: 2.8, cacheRead: 0.14 },
  "glm-5": { input: 0.7, output: 2.8, cacheRead: 0.14 },
  "glm-4-plus": { input: 0.7, output: 2.8, cacheRead: 0.14 },
  "minimax-m2": { input: 0.5, output: 2.0, cacheRead: 0.1 },
  "doubao-seed": { input: 0.4, output: 1.6, cacheRead: 0.08 },
};

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;

/** Fast, deterministic BPE token approximation (~0.85 tok/CJK char, ~1 tok/3.8 ASCII chars). */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  const cjkMatches = text.match(CJK_CHAR_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const otherCount = Math.max(0, text.length - cjkCount);
  return Math.max(1, Math.ceil(cjkCount * 0.85 + otherCount / 3.8));
}

export function estimateToolsTokens(tools: readonly ToolSchema[]): number {
  if (tools.length === 0) return 0;
  let total = 16;
  for (const tool of tools) {
    total +=
      12
      + estimateTextTokens(tool.name)
      + estimateTextTokens(tool.description)
      + estimateTextTokens(JSON.stringify(tool.parameters ?? {}));
  }
  return total;
}

export function estimateMessagesTokens(messages: readonly Message[]): number {
  if (messages.length === 0) return 0;
  let total = 0;
  for (const message of messages) {
    total += 4;
    for (const block of message.content) {
      if (block.type === "text") {
        total += estimateTextTokens(block.text);
      } else if (block.type === "thinking") {
        if (block.signature !== undefined && block.text) {
          total += estimateTextTokens(block.text);
        } else if (block.redacted !== undefined) {
          total += Math.ceil(block.redacted.length / 6);
        }
      } else if (block.type === "tool-call") {
        total += 10 + estimateTextTokens(block.name) + estimateTextTokens(JSON.stringify(block.arguments ?? {}));
      } else if (block.type === "image") {
        total += 768;
      }
    }
  }
  return total;
}

export function estimateSingleAssistantReplyTokens(
  event: Extract<SessionEvent, { type: "assistant" }>,
): number {
  let total = 4;
  for (const block of event.data.content) {
    if (block.type === "text") total += estimateTextTokens(block.text);
    else if (block.type === "tool-call") {
      total += 10 + estimateTextTokens(block.name) + estimateTextTokens(JSON.stringify(block.arguments ?? {}));
    } else if (block.type === "thinking" && block.signature !== undefined && block.text) {
      total += estimateTextTokens(block.text);
    }
  }
  return total;
}

export function estimateEventContentTokens(event: SessionEvent): number {
  if (event.type === "assistant") return estimateSingleAssistantReplyTokens(event);
  if (event.type === "user" || event.type === "tool-result") {
    let total = 4;
    for (const block of event.data.content) {
      if (block.type === "text") total += estimateTextTokens(block.text);
      else if (block.type === "image") total += 768;
    }
    return total;
  }
  return 0;
}

export function inferContextWindow(modelId: string | undefined): number {
  if (!modelId) return 128_000;
  const lower = modelId.trim().toLowerCase();
  if (/(?:^|[-_/:.])1m(?:$|[-_/:.])|1000k/.test(lower)) return 1_000_000;
  if (/^gemini-(?:1\.5|2\.5|2-5|3)/.test(lower) || /gemini-(?:1\.5|2\.5|2-5|3)/.test(lower)) return 1_000_000;
  if (/gpt-4[.-]1/.test(lower)) return 1_000_000;
  if (/qwen3-coder-plus/.test(lower)) return 1_000_000;
  if (/gpt-5/.test(lower)) return 400_000;
  if (/claude-/.test(lower)) return 200_000;
  if (/(?:^|\/)(?:o1|o3|o4)(?:$|[-_])/.test(lower)) return 200_000;
  if (/kimi-k[23]/.test(lower)) return 256_000;
  if (/256k/.test(lower)) return 256_000;
  if (/200k/.test(lower)) return 200_000;
  if (/64k/.test(lower)) return 64_000;
  if (/32k/.test(lower)) return 32_000;
  return 128_000;
}

function lookupSupplementalPricing(modelId: string): ModelPricing | undefined {
  const key = normalizePricingModelId(modelId);
  if (!key) return undefined;
  const exact = SUPPLEMENTAL_PRICING[key];
  if (exact !== undefined) return exact;
  let bestKey = "";
  let bestPrice: ModelPricing | undefined;
  for (const [candidate, price] of Object.entries(SUPPLEMENTAL_PRICING)) {
    if (candidate.length > bestKey.length && (key === candidate || key.startsWith(`${candidate}-`))) {
      bestKey = candidate;
      bestPrice = price;
    }
  }
  return bestPrice;
}

export function estimateSessionCostWithFallback(ctx: Context, summary: SessionSummary): number {
  const pricing = ctx.get("pricing");
  if (summary.modelUsage !== undefined && summary.modelUsage.length > 0) {
    let total = 0;
    for (const bucket of summary.modelUsage) {
      const primary = pricing !== undefined ? pricing.estimateCallCost(bucket.provider, bucket.model, bucket.usage) : 0;
      if (primary > 0) {
        total += primary;
      } else {
        total += estimateUsageCost(bucket.usage, lookupSupplementalPricing(bucket.model));
      }
    }
    return total;
  }
  return pricing !== undefined ? pricing.estimateSessionCost(summary) : 0;
}

export function isTurnTelemetryRecord(value: unknown): value is TurnTelemetryRecord {
  if (typeof value !== "object" || value === null) return false;
  const rec = value as Record<string, unknown>;
  return rec.v === 1 && typeof rec.callUid === "string" && typeof rec.turnDurationMs === "number";
}

export function isContentChunk(chunk: StreamChunk): boolean {
  return (
    chunk.type === "text-delta"
    || chunk.type === "thinking-delta"
    || chunk.type === "thinking-redacted"
    || chunk.type === "tool-call-start"
    || chunk.type === "tool-call-delta"
  );
}

function formatCompactTokensMarkdown(tokens: number): string {
  if (tokens <= 0) return "0";
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return Number.isInteger(Math.round(m * 10) / 10) ? `${Math.round(m)}M` : `${m.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    const k = tokens / 1_000;
    return k >= 100 ? `~${Math.round(k)}K` : `~${k.toFixed(1).replace(/\.0$/, "")}K`;
  }
  return `~${tokens}`;
}

function formatWindowTokensMarkdown(tokens: number): string {
  if (tokens >= 990_000 && tokens <= 1_060_000) return "1M";
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number(m.toFixed(1))}M`;
  }
  if (tokens >= 128_000 && tokens <= 132_000) return "128K";
  if (tokens >= 256_000 && tokens <= 263_000) return "256K";
  return `${Math.round(tokens / 1_000)}K`;
}

function formatDurationChinese(ms: number): string {
  if (ms <= 0) return "—";
  const totalSec = ms / 1_000;
  if (totalSec < 60) {
    return totalSec < 10 ? `${totalSec.toFixed(1)}秒` : `${Math.round(totalSec)}秒`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = Math.round(totalSec % 60);
  return `${mins}分${secs}秒`;
}

function formatCostValue(costUsd: number, currency: "CNY" | "USD", rate: number): string {
  const symbol = currency === "CNY" ? "¥" : "$";
  const val = currency === "CNY" ? costUsd * rate : costUsd;
  if (val <= 0) return `${symbol}0.00`;
  if (val >= 10) return `${symbol}${val.toFixed(1)}`;
  if (val >= 0.1) return `${symbol}${val.toFixed(2)}`;
  if (val >= 0.001) return `${symbol}${val.toFixed(3)}`;
  return `<${symbol}0.001`;
}

export function formatUsageMarkdown(
  snap: SessionUsageInspectResult,
  currency: "CNY" | "USD",
  rate: number,
): string {
  const liveExtra = snap.telemetry.activeTurnStartedAt !== null
    ? Math.max(0, Date.now() - snap.telemetry.activeTurnStartedAt)
    : 0;
  const durationStr = formatDurationChinese(snap.telemetry.activeDurationMs + liveExtra);
  const ttftStr = snap.telemetry.avgTtftMs !== null
    ? `${(snap.telemetry.avgTtftMs / 1_000).toFixed(1)}秒`
    : "—";
  const tpsStr = snap.telemetry.outputTps !== null
    ? `${snap.telemetry.outputTps >= 10 ? Math.round(snap.telemetry.outputTps) : snap.telemetry.outputTps.toFixed(1)} tok/s`
    : "—";
  const costStr = formatCostValue(snap.telemetry.costUsd, currency, rate);
  const totalCostStr = formatCostValue(snap.telemetry.totalCostUsd, currency, rate);
  const cacheStr = snap.telemetry.cacheHitPercent !== null ? `${snap.telemetry.cacheHitPercent}%` : "—";

  const lines = [
    `### 会话用量与上下文统计`,
    ``,
    `- **上下文已用**：**${snap.context.percent}%**（${formatCompactTokensMarkdown(snap.context.usedTokens)} / ${formatWindowTokensMarkdown(snap.context.contextWindow)}）`,
    `  - 系统提示词：\`${formatCompactTokensMarkdown(snap.context.systemTokens)}\``,
    `  - 工具定义：\`${formatCompactTokensMarkdown(snap.context.toolTokens)}\``,
    `  - 对话消息：\`${formatCompactTokensMarkdown(snap.context.messageTokens)}\``,
    `- **总用时**：${durationStr}`,
    `- **首 token 平均 (TTFT)**：${ttftStr}`,
    `- **输出速度 (TPS)**：${tpsStr}`,
    `- **费用**：${costStr}${snap.telemetry.subagentCount > 0 ? `（含 ${snap.telemetry.subagentCount} 个子代理合计 ${totalCostStr}）` : ""}`,
    `- **缓存命中**：${cacheStr}`,
  ];
  return lines.join("\n");
}
