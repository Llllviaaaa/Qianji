import { Context, Service } from "@deepseek-ai/cordis";
import type { SecretRef } from "./credentials.ts";
import { LlmError, toLlmError } from "./errors.ts";
import { FailoverRouter, formatModelTarget, isFailoverEligibleError } from "./failover.ts";
import { markFreshConnectionSignal } from "./http.ts";
import type { Effort, FinishReason, LlmErrorInfo, LlmRequest, ModelInfo, ProviderInfo, StreamChunk, Usage } from "./types.ts";
import { errorMessage } from "@qianji/protocol";

declare module "@deepseek-ai/cordis" {
  interface Context {
    llm: LlmService;
  }

  interface Events {
    /**
     * Middleware around every model call. A listener may change `request` in
     * place before calling `next()`, and may wrap the stream `next()` returns.
     */
    "llm/request"(request: LlmRequest, next: () => AsyncIterable<StreamChunk>): AsyncIterable<StreamChunk>;
    /** One call finished (after any retries), with what it cost. */
    "llm/response"(response: LlmResponseInfo): void;
    /** Fired whenever an LLM wire-protocol plugin registers or unregisters on `ctx.llm`. */
    "llm/protocols-changed"(): void;
  }
}

export interface LlmAdapter {
  /**
   * Stream one call. Either yield a `finish` chunk or throw; the service turns
   * a throw into `finish { reason: "error" }`. Must stop when `signal` aborts.
   */
  stream(request: LlmRequest, signal: AbortSignal): AsyncIterable<StreamChunk>;
  /** The models the provider advertises, merged with any configured ones. */
  listModels?(signal?: AbortSignal): Promise<ModelInfo[]>;
}

export interface LlmProtocolProviderInput {
  id: string;
  name?: string;
  baseUrl?: string;
  apiKey?: SecretRef;
  headers?: Record<string, string>;
  reasoningEffort?: boolean;
  models?: ModelInfo[];
}

export interface LlmProtocolSpec {
  requiresBaseUrl?: boolean;
  defaultBaseUrl?: string;
  normalizeBaseUrl?: (baseUrl?: string) => string;
  createAdapter(ctx: Context, provider: LlmProtocolProviderInput): LlmAdapter;
}

export interface LlmResponseInfo {
  provider: string;
  model: string;
  usage: Usage;
  reason: FinishReason;
  error?: LlmErrorInfo;
  attempts: number;
  durationMs: number;
}

export interface LlmServiceConfig {
  /** Total tries for a call when retryable errors occur (default 5). */
  maxAttempts?: number;
  /** First retry delay; doubles per retry. A provider's Retry-After wins. */
  baseDelayMs?: number;
  /** Symmetric jitter ratio in `[0, 1]` applied to exponential backoff delays (default `0.2`, i.e. ±20%). */
  jitterRatio?: number;
  /** Random source in `[0, 1)` used for retry jitter (default `Math.random`). */
  random?: () => number;
  /** Skip automatic retries when a pre-TTFB attempt hung with zero output for at least this long (default 45_000 ms). */
  maxRetryableAttemptMs?: number;
  /** Step down reasoning `effort` on retry when an active stream ran at least this long before dropping (default 60_000 ms). */
  longStreamStepDownMs?: number;
  /** Ordered `"provider/model"` targets tried when the active model fails with overload, rate-limit, or quota exhaustion. */
  fallbackModels?: string[];
  /** Cooldown duration in ms for a failed target before automatically reverting to primary (default `120_000`). */
  fallbackCooldownMs?: number;
  /** Clock source in ms (default `Date.now`). */
  now?: () => number;
}

const DEFAULT_BASE_DELAY_MS = 1_000;
const DEFAULT_JITTER_RATIO = 0.2;
const MAX_RETRY_DELAY_MS = 60_000;
const DEFAULT_MAX_RETRYABLE_ATTEMPT_MS = 45_000;
const DEFAULT_LONG_STREAM_STEP_DOWN_MS = 60_000;

function stepDownEffort(effort: Effort | undefined): Effort | undefined {
  if (effort === "max") return "xhigh";
  if (effort === "xhigh") return "high";
  if (effort === "high") return "medium";
  if (effort === "medium") return "low";
  return undefined;
}

function shouldStepDownOnEmptyFailure(producedContent: boolean, error: LlmErrorInfo): boolean {
  return !producedContent && error.kind === "server" && /empty response stream|finish_reason=|finishReason=/i.test(error.message);
}

function resetUsage(usage: Usage): void {
  usage.inputTokens = 0;
  usage.outputTokens = 0;
  usage.cacheReadTokens = 0;
  usage.cacheWriteTokens = 0;
  delete usage.reasoningTokens;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}

/** Adapter and wire-protocol registry plus the single streaming call surface (ADR 0007). */
export class LlmService extends Service {
  private readonly adapters = new Map<string, { info: ProviderInfo; adapter: LlmAdapter }>();
  private readonly protocols = new Map<string, LlmProtocolSpec>();
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly jitterRatio: number;
  private readonly random: () => number;
  private readonly now: () => number;
  private readonly maxRetryableAttemptMs: number;
  private readonly longStreamStepDownMs: number;
  readonly failover: FailoverRouter;

  constructor(ctx: Context, config: LlmServiceConfig = {}) {
    super(ctx, "llm");
    this.maxAttempts = Math.max(1, config.maxAttempts ?? 5);
    const rawBase = config.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
    this.baseDelayMs = Number.isFinite(rawBase) ? Math.max(0, rawBase) : DEFAULT_BASE_DELAY_MS;
    const rawJitter = config.jitterRatio ?? DEFAULT_JITTER_RATIO;
    this.jitterRatio = Number.isFinite(rawJitter) ? Math.min(1, Math.max(0, rawJitter)) : DEFAULT_JITTER_RATIO;
    this.random = config.random ?? Math.random;
    this.now = config.now ?? (() => Date.now());
    this.maxRetryableAttemptMs = Math.max(1_000, config.maxRetryableAttemptMs ?? DEFAULT_MAX_RETRYABLE_ATTEMPT_MS);
    this.longStreamStepDownMs = Math.max(1_000, config.longStreamStepDownMs ?? DEFAULT_LONG_STREAM_STEP_DOWN_MS);
    this.failover = new FailoverRouter({
      fallbackModels: config.fallbackModels,
      fallbackCooldownMs: config.fallbackCooldownMs,
      now: this.now,
    });
  }

  /** Update `fallbackModels` and `fallbackCooldownMs` dynamically (e.g. on `harness.json` reload). */
  configureFailover(options: { fallbackModels?: readonly string[]; fallbackCooldownMs?: number }): void {
    this.failover.configure(options);
  }

  /** Compute the next retry delay in ms, honoring explicit `retryAfterMs` and applying bounded symmetric jitter otherwise. */
  retryDelay(attempt: number, retryAfterMs?: number): number {
    if (retryAfterMs !== undefined && Number.isFinite(retryAfterMs)) {
      return Math.min(Math.max(0, retryAfterMs), MAX_RETRY_DELAY_MS);
    }
    const base = this.baseDelayMs * 2 ** Math.max(0, attempt - 1);
    if (base <= 0 || this.jitterRatio === 0) {
      return Math.min(Math.max(0, base), MAX_RETRY_DELAY_MS);
    }
    const rawSample = this.random();
    const sample = Number.isFinite(rawSample) ? Math.min(1, Math.max(0, rawSample)) : 0.5;
    const factor = 1 - this.jitterRatio + 2 * this.jitterRatio * sample;
    return Math.min(Math.max(0, Math.round(base * factor)), MAX_RETRY_DELAY_MS);
  }

  /** Register a wire-protocol factory (e.g. `"openai-compat"`, `"anthropic"`, or a custom protocol plugin). */
  registerProtocol(api: string, spec: LlmProtocolSpec): () => void {
    const normalized = api.trim();
    if (normalized === "") throw new Error("LLM protocol id must be non-empty");
    this.protocols.set(normalized, spec);
    this.ctx.emit("llm/protocols-changed");
    let disposed = false;
    const once = (): void => {
      if (disposed) return;
      disposed = true;
      if (this.protocols.get(normalized) === spec) {
        this.protocols.delete(normalized);
        this.ctx.emit("llm/protocols-changed");
      }
    };
    if (this.ctx?.fiber?.uid != null && this.ctx.fiber.state !== 5) {
      try {
        return this.ctx.effect(() => once, `llm.registerProtocol:${normalized}`) as unknown as () => void;
      } catch {
        return once;
      }
    }
    return once;
  }

  getProtocol(api: string): LlmProtocolSpec | undefined {
    return this.protocols.get(api);
  }

  listProtocols(): string[] {
    return [...this.protocols.keys()];
  }

  instantiateProtocolAdapter(
    api: string,
    provider: LlmProtocolProviderInput,
    callerCtx?: Context,
  ): { info: ProviderInfo; adapter: LlmAdapter } | undefined {
    const spec = this.protocols.get(api);
    if (spec === undefined) return undefined;
    const baseUrl = spec.normalizeBaseUrl !== undefined
      ? spec.normalizeBaseUrl(provider.baseUrl)
      : (provider.baseUrl ?? spec.defaultBaseUrl ?? "");
    return {
      info: {
        id: provider.id,
        name: provider.name ?? provider.id,
        api,
        baseUrl,
      },
      adapter: spec.createAdapter(callerCtx ?? this.ctx, provider),
    };
  }

  /** Serve `info.id` with `adapter`. Automatically cleans up with the caller's Cordis fiber. */
  registerAdapter(info: ProviderInfo, adapter: LlmAdapter): () => void {
    if (this.adapters.has(info.id)) throw new Error(`LLM provider ${info.id} is already registered`);
    const entry = { info, adapter };
    this.adapters.set(info.id, entry);
    let disposed = false;
    const once = (): void => {
      if (disposed) return;
      disposed = true;
      if (this.adapters.get(info.id) === entry) this.adapters.delete(info.id);
    };
    if (this.ctx?.fiber?.uid != null && this.ctx.fiber.state !== 5) {
      try {
        return this.ctx.effect(() => once, `llm.registerAdapter:${info.id}`) as unknown as () => void;
      } catch {
        return once;
      }
    }
    return once;
  }

  listProviders(): ProviderInfo[] {
    return [...this.adapters.values()].map(({ info }) => ({ ...info }));
  }

  async listModels(provider: string, signal?: AbortSignal): Promise<ModelInfo[]> {
    const entry = this.adapters.get(provider);
    if (entry === undefined) throw new Error(`Unknown LLM provider ${provider}`);
    return entry.adapter.listModels === undefined ? [] : entry.adapter.listModels(signal);
  }

  /**
   * Stream one model call. Retryable failures (including mid-stream socket
   * resets or truncated SSE streams) emit a `retry` chunk so downstream
   * assemblers/UI discard partial blocks before the next attempt; the stream
   * always ends with exactly one `finish` chunk and never throws.
   */
  async *stream(request: LlmRequest, signal: AbortSignal = new AbortController().signal): AsyncGenerator<StreamChunk> {
    const started = this.now();
    const usage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    let attempts = 0;
    let targetAttempts = 0;
    let currentEffort: Effort | undefined = request.effort;
    let finish: Extract<StreamChunk, { type: "finish" }> | undefined;

    const primary = { provider: request.provider, model: request.model };
    const hasProvider = (providerId: string): boolean => this.adapters.has(providerId);
    let activeTarget = this.failover.selectInitialTarget(primary, hasProvider);
    const triedTargets = new Set<string>([formatModelTarget(primary), formatModelTarget(activeTarget)]);

    let entry = this.adapters.get(activeTarget.provider);
    if (entry === undefined) {
      finish = { type: "finish", reason: "error", error: { kind: "invalid-request", message: `Unknown LLM provider ${activeTarget.provider}`, retryable: false } };
    }
    if (finish === undefined && signal.aborted) {
      finish = { type: "finish", reason: "aborted" };
    }

    let forceFreshConnection = false;

    while (finish === undefined && entry !== undefined) {
      attempts += 1;
      targetAttempts += 1;
      const attemptStarted = this.now();
      const attemptRequest: LlmRequest = {
        ...request,
        provider: activeTarget.provider,
        model: activeTarget.model,
        messages: [...request.messages],
        ...(currentEffort === undefined ? {} : { effort: currentEffort }),
      };
      const attemptController: AbortController | undefined = forceFreshConnection ? new AbortController() : undefined;
      const onParentAbort: (() => void) | undefined =
        attemptController === undefined ? undefined : () => attemptController.abort();
      if (attemptController !== undefined) {
        if (signal.aborted) attemptController.abort();
        else if (onParentAbort !== undefined) signal.addEventListener("abort", onParentAbort, { once: true });
        markFreshConnectionSignal(attemptController.signal);
      }
      const attemptSignal: AbortSignal = attemptController?.signal ?? signal;
      let producedContent = false;
      let failure: LlmError | undefined;
      try {
        const currentEntry = entry;
        const source = this.ctx.waterfall("llm/request", attemptRequest, () => currentEntry.adapter.stream(attemptRequest, attemptSignal));
        for await (const chunk of source) {
          if (chunk.type === "finish") {
            finish = chunk;
            break;
          }
          if (chunk.type === "usage") {
            for (const key of Object.keys(chunk.usage) as Array<keyof Usage>) {
              const value = chunk.usage[key];
              if (typeof value === "number") usage[key] = value;
            }
          } else if (chunk.type !== "retry") {
            producedContent = true;
          }
          yield chunk;
        }
        if (finish === undefined && !signal.aborted) {
          failure = new LlmError({
            kind: "network",
            message: `${activeTarget.provider} ended the stream before completion`,
            retryable: true,
          });
        }
      } catch (error) {
        failure = toLlmError(error, signal);
      } finally {
        if (onParentAbort !== undefined) {
          signal.removeEventListener("abort", onParentAbort);
        }
      }

      if (signal.aborted) {
        finish = { type: "finish", reason: "aborted" };
        break;
      }
      const errorInfo = failure?.toInfo() ?? (finish?.reason === "error" ? finish.error : undefined);
      if (errorInfo === undefined) break;
      const attemptElapsedMs = this.now() - attemptStarted;
      if (
        !errorInfo.retryable
        || targetAttempts >= this.maxAttempts
        || (!producedContent && attemptElapsedMs >= this.maxRetryableAttemptMs)
        || (producedContent && attemptElapsedMs >= this.longStreamStepDownMs && targetAttempts >= 3)
      ) {
        if (isFailoverEligibleError(errorInfo)) {
          this.failover.markCooldown(activeTarget);
          const nextTarget = this.failover.nextFallback(triedTargets, hasProvider);
          const nextEntry = nextTarget === undefined ? undefined : this.adapters.get(nextTarget.provider);
          if (nextTarget !== undefined && nextEntry !== undefined) {
            triedTargets.add(formatModelTarget(nextTarget));
            this.ctx.logger("llm").warn(
              "%s/%s failed (%s); failing over to %s/%s (cooldown %dms)",
              activeTarget.provider,
              activeTarget.model,
              errorInfo.message,
              nextTarget.provider,
              nextTarget.model,
              this.failover.cooldownDurationMs,
            );
            activeTarget = nextTarget;
            entry = nextEntry;
            targetAttempts = 0;
            currentEffort = request.effort;
            forceFreshConnection = false;
            finish = undefined;
            resetUsage(usage);
            yield {
              type: "retry",
              attempt: 1,
              maxAttempts: this.maxAttempts,
              delayMs: 0,
              error: errorInfo,
            };
            continue;
          }
        }
        finish = { type: "finish", reason: "error", error: errorInfo };
        break;
      }
      let steppedEffort: Effort | undefined;
      if ((producedContent && attemptElapsedMs >= this.longStreamStepDownMs) || shouldStepDownOnEmptyFailure(producedContent, errorInfo)) {
        const lowered = stepDownEffort(currentEffort);
        if (lowered !== undefined) {
          currentEffort = lowered;
          steppedEffort = lowered;
        }
      }
      forceFreshConnection = errorInfo.kind === "network";
      resetUsage(usage);
      const retryAfter = failure?.retryAfter;
      const retryAfterMs = retryAfter === undefined ? undefined : retryAfter * 1000;
      const delay = this.retryDelay(targetAttempts, retryAfterMs);
      this.ctx.logger("llm").warn(
        "%s/%s attempt %d failed after %dms (%s); retrying in %d ms%s",
        activeTarget.provider,
        activeTarget.model,
        targetAttempts,
        attemptElapsedMs,
        errorInfo.message,
        delay,
        steppedEffort === undefined ? "" : ` with effort=${steppedEffort}`,
      );
      finish = undefined;
      yield {
        type: "retry",
        attempt: targetAttempts,
        maxAttempts: this.maxAttempts,
        delayMs: delay,
        error: errorInfo,
        ...(steppedEffort === undefined ? {} : { effort: steppedEffort }),
      };
      await sleep(delay, signal);
      if (signal.aborted) finish = { type: "finish", reason: "aborted" };
    }

    const final = finish ?? { type: "finish" as const, reason: "aborted" as const };
    yield final;
    try {
      this.ctx.emit("llm/response", {
        provider: activeTarget.provider,
        model: activeTarget.model,
        usage,
        reason: final.reason,
        ...(final.error === undefined ? {} : { error: final.error }),
        attempts,
        durationMs: this.now() - started,
      });
    } catch (emitError) {
      this.ctx.logger("llm").warn(
        "llm/response listener failed: %s",
        errorMessage(emitError),
      );
    }
    this.ctx.logger("llm").info(
      "%s/%s %s in %d out %d cache %d/%d %dms%s%s",
      activeTarget.provider, activeTarget.model, final.reason, usage.inputTokens, usage.outputTokens, usage.cacheReadTokens, usage.cacheWriteTokens,
      this.now() - started, attempts > 1 ? ` after ${attempts} attempts` : "",
      final.error !== undefined ? ` (${final.error.message})` : "",
    );
  }
}
