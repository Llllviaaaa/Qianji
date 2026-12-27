/**
 * The model settings page on the Harness Host (docs/adr/0014): the Host's
 * providers.json in the shapes the page already renders. Pi's API names map
 * onto the Host's four native adapters (`openai-compat`, `openai-responses`,
 * `anthropic`, and `gemini`).
 */
import type { ProviderConfigInfo, ProviderDraft, ProviderWireApi } from "@qianji/protocol";
import type { ModelSummary } from "@qianji/protocol";
import type {
  ModelProviderCheckResult,
  ModelProviderConfig,
  ModelProviderInput,
  ModelProviderModel,
  ModelThinkingLevel,
} from "../types";
import { HarnessRpcError } from "./harnessClient";
import { harnessRuntimes, isRpcMethodNotFound } from "./harnessRuntime";
import { parseUiLlmError } from "./llmError";
import { canRetainProviderKey, errorMessage } from "@qianji/protocol";

type HostApi = ProviderWireApi;

const PI_API: Record<HostApi, string> = {
  "openai-compat": "openai-completions",
  "openai-responses": "openai-responses",
  anthropic: "anthropic-messages",
  gemini: "google-generative-ai",
};

/** Pi's API name as the Host's adapter. */
export function hostApi(api: string): HostApi {
  if (api === "" || api === "openai-completions") return "openai-compat";
  if (api === "openai-responses") return "openai-responses";
  if (api === "anthropic-messages") return "anthropic";
  if (api === "google-generative-ai") return "gemini";
  throw new Error(`Harness 引擎暂不支持 ${api} 协议，请改用 OpenAI、Anthropic 或 Gemini`);
}

function modelFromHost(model: ModelSummary): ModelProviderModel {
  return {
    id: model.id,
    name: model.name ?? model.id,
    reasoning: model.reasoning === true,
    ...(model.thinkingLevel ? { thinkingLevel: model.thinkingLevel } : {}),
    ...(model.thinkingLevels && model.thinkingLevels.length > 0 ? { thinkingLevels: [...model.thinkingLevels] } : {}),
    input: model.input ?? ["text"],
    contextWindow: model.contextWindow ?? null,
    maxTokens: model.maxOutputTokens ?? null,
    ...(model.cost ? { cost: { ...model.cost } } : {}),
  };
}

function modelToHost(model: ModelProviderModel): ModelSummary {
  const hasCost = model.cost !== undefined && model.cost !== null
    && Number.isFinite(model.cost.input) && Number.isFinite(model.cost.output)
    && (model.cost.input > 0 || model.cost.output > 0);
  const cleanLevels = model.thinkingLevels
    ?.map((lvl) => lvl.trim())
    .filter((lvl, idx, arr) => lvl !== "" && arr.indexOf(lvl) === idx);
  return {
    id: model.id,
    ...(model.name && model.name !== model.id ? { name: model.name } : {}),
    reasoning: model.reasoning,
    ...(model.thinkingLevel ? { thinkingLevel: model.thinkingLevel } : {}),
    ...(model.reasoning && cleanLevels && cleanLevels.length > 0 ? { thinkingLevels: cleanLevels } : {}),
    input: model.input.filter((kind): kind is "text" | "image" => kind === "text" || kind === "image"),
    ...(model.contextWindow ? { contextWindow: model.contextWindow } : {}),
    ...(model.maxTokens ? { maxOutputTokens: model.maxTokens } : {}),
    ...(hasCost && model.cost ? { cost: { ...model.cost } } : {}),
  };
}

export function configFromHost(provider: ProviderConfigInfo): ModelProviderConfig {
  return {
    id: provider.id,
    name: provider.name ?? provider.id,
    baseUrl: provider.baseUrl ?? "",
    // A protocol a plugin registered has no Pi name; it is shown as it is.
    api: PI_API[provider.api as HostApi] ?? provider.api,
    hasApiKey: provider.keySource !== "none",
    apiKeySource: provider.keySource,
    authHeader: false,
    models: (provider.models ?? []).map(modelFromHost),
  };
}

export function draftToHost(input: ModelProviderInput): ProviderDraft {
  return {
    ...(input.originalId ? { originalId: input.originalId } : {}),
    id: input.id.trim(),
    name: input.name.trim(),
    baseUrl: input.baseUrl.trim(),
    api: hostApi(input.api),
    apiKey: input.apiKey,
    keepExistingApiKey: input.keepExistingApiKey,
    models: input.models.map(modelToHost),
  };
}

export function summaryFromHost(provider: ProviderConfigInfo, models: ModelSummary[]): ProviderSummary {
  const byDiscovered = new Map(models.map((model) => [model.id, model]));
  const explicitModels = provider.models ?? [];
  const configured = new Map(
    explicitModels.map((model) => {
      const remote = byDiscovered.get(model.id);
      return [model.id, model.cost === undefined && remote?.cost !== undefined ? { ...model, cost: remote.cost } : model];
    }),
  );
  // Strictly keep ONLY explicitly selected models when `provider.models` is configured;
  // fall back to `models` only for unconfigured/auto-discovered entries.
  const all = configured.size > 0 ? [...configured.values()] : models;
  return {
    id: provider.id,
    name: provider.name ?? provider.id,
    configured: provider.keySource !== "none",
    keySource: provider.keySource,
    baseUrl: provider.baseUrl ?? "",
    models: all.map((model): ProviderModelSummary => ({
      id: model.id,
      name: model.name ?? model.id,
      reasoning: model.reasoning === true,
      ...(model.thinkingLevel ? { thinkingLevel: model.thinkingLevel } : {}),
      ...(model.thinkingLevels && model.thinkingLevels.length > 0 ? { thinkingLevels: [...model.thinkingLevels] } : {}),
      input: model.input ?? ["text"],
      contextWindow: model.contextWindow ?? null,
      maxTokens: model.maxOutputTokens ?? null,
      cost: model.cost ? { input: model.cost.input, output: model.cost.output } : null,
    })),
  };
}

async function hostConfigs(): Promise<ProviderConfigInfo[]> {
  return (await harnessRuntimes.call("provider.configs")).providers;
}

/** A model as the settings page lists it. */
export interface ProviderModelSummary {
  id: string;
  name: string;
  reasoning: boolean;
  thinkingLevel?: ModelThinkingLevel;
  thinkingLevels?: string[];
  input: string[];
  contextWindow: number | null;
  maxTokens: number | null;
  cost: { input: number; output: number } | null;
}

/** A provider as the settings page lists it: its models, and where its key comes from. */
export interface ProviderSummary {
  id: string;
  name: string;
  configured: boolean;
  /** A key saved in secrets.dat, a `$VARIABLE` reference, or none. */
  keySource: ProviderConfigInfo["keySource"];
  baseUrl: string;
  models: ProviderModelSummary[];
}

export const harnessProviders = {
  /** Show and edit the same snapshot, even when the service changes during discovery. */
  async catalog() {
    const entries = await hostConfigs();
    const providers = await Promise.all(entries.map(async (provider) => {
      const models = await harnessRuntimes.call("model.list", { provider: provider.id }).then((result) => result.models, () => [] as ModelSummary[]);
      return summaryFromHost(provider, models);
    }));
    return { providers, configs: entries.map(configFromHost) };
  },
  configs: async (): Promise<ModelProviderConfig[]> => (await hostConfigs()).map(configFromHost),
  discover: async (input: ModelProviderInput): Promise<ModelProviderModel[]> => (
    (await harnessRuntimes.call("provider.discover", { provider: draftToHost(input) })).models.map(modelFromHost)
  ),
  save: async (input: ModelProviderInput): Promise<void> => {
    await harnessRuntimes.call("provider.save", { provider: draftToHost(input) });
  },
  /** Set or, with "", remove a provider's key, keeping the rest of it. */
  setKey: async (id: string, apiKey: string, expected: ModelProviderConfig | undefined): Promise<void> => {
    const provider = (await hostConfigs()).find((entry) => entry.id === id);
    if (provider === undefined) throw new Error(`没有名为 ${id} 的 provider`);
    // Another window can change a provider while this key form is open.
    if (expected?.id !== id || !canRetainProviderKey(expected, configFromHost(provider))) {
      throw new Error("服务地址已变化，请刷新模型目录后再操作。");
    }
    const { keySource: _keySource, ...rest } = provider;
    await harnessRuntimes.call("provider.save", { provider: { ...rest, originalId: id, apiKey, keepExistingApiKey: false } });
  },
  delete: async (id: string): Promise<void> => {
    await harnessRuntimes.call("provider.delete", { id });
  },
  check: async (id: string): Promise<ModelProviderCheckResult & { modelIds?: string[]; unavailable?: boolean }> => {
    try {
      const { models } = await harnessRuntimes.call("provider.check", { id });
      const modelIds = models.map(model => model.id);
      if (modelIds.length === 0) {
        return { ok: false, unavailable: true, message: "未获取到模型列表。部分服务不提供列表，请核对接口地址和模型 ID。" };
      }
      return { ok: true, message: `已获取 ${modelIds.length} 个模型`, modelIds };
    } catch (error) {
      // model.list can return the locally configured IDs without touching the
      // service. It cannot stand in for a live check on an older Host.
      if (isRpcMethodNotFound(error)) {
        return { ok: false, unavailable: true, message: "当前后台不支持连接测试，请更新千机后重试。" };
      }
      const parsed = error instanceof HarnessRpcError ? parseUiLlmError(error.data, id) : undefined;
      return {
        ok: false,
        message: parsed?.message ?? (errorMessage(error)),
        ...(parsed === undefined ? {} : { error: parsed }),
      };
    }
  },
};
