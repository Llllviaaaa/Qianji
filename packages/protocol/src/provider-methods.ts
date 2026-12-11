/** Model providers (providers.json): what the settings page reads and writes. */
import type { ModelListParams, ModelListResult, ModelSummary, ProviderKeySource, ProviderListResult, ProviderWireApi } from "./methods.ts";

/** One of the built-in wire protocols, or one a plugin registered. */
export type ProviderProtocolName = ProviderWireApi | (string & {});

/** A provider as the settings form sends it. */
export interface ProviderDraft {
  /** The id the entry had before this edit; absent for a new provider. */
  originalId?: string | null;
  id: string;
  name?: string;
  baseUrl?: string;
  api: ProviderProtocolName;
  /** The typed key; when empty, `keepExistingApiKey` says whether the saved one stays. */
  apiKey?: string;
  keepExistingApiKey?: boolean;
  headers?: Record<string, string>;
  reasoningEffort?: boolean;
  models?: ModelSummary[];
}

/** A configured provider for the form: everything but the key, and where the key comes from. */
export interface ProviderConfigInfo {
  api: ProviderProtocolName;
  id: string;
  name?: string;
  baseUrl?: string;
  headers?: Record<string, string>;
  reasoningEffort?: boolean;
  models?: ModelSummary[];
  keySource: ProviderKeySource;
}

export interface ProviderRpcMethodMap {
  "provider.list": { params: Record<string, never>; result: ProviderListResult };
  "provider.configs": { params: Record<string, never>; result: { providers: ProviderConfigInfo[] } };
  "provider.save": { params: { provider: ProviderDraft }; result: { provider: ProviderConfigInfo } };
  "provider.delete": { params: { id: string }; result: Record<string, never> };
  /** The models an unsaved provider offers. */
  "provider.discover": { params: { provider: ProviderDraft }; result: ModelListResult };
  /** Asks a saved provider's endpoint for its models. */
  "provider.check": { params: { id: string }; result: ModelListResult };
  "model.list": { params: ModelListParams; result: ModelListResult };
}
