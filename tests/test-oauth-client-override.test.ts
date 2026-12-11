/**
 * The OAuth app credentials a user types in Settings, as stored in the keychain.
 */
import type { Credentials } from "@qianji/llm";
import { describe, expect, it } from "vitest";
import { clearGitHubOAuthClientConfig, saveGitHubOAuthClientConfig } from "../packages/host/src/bot/connectors/github-oauth.ts";
import { clearGoogleOAuthClientConfig, saveGoogleOAuthClientConfig } from "../packages/host/src/bot/connectors/google-oauth.ts";

function vault(initial: Record<string, string> = {}, writable = true) {
  const entries = new Map(Object.entries(initial));
  const credentials = {
    writable,
    set: async (key: string, value: string) => void entries.set(key, value),
    delete: async (key: string) => entries.delete(key),
  } as unknown as Credentials;
  return { credentials, contents: () => Object.fromEntries(entries) };
}

describe.each([
  { provider: "GitHub", prefix: "github-oauth", save: saveGitHubOAuthClientConfig, clear: clearGitHubOAuthClientConfig, legacy: [] as string[] },
  { provider: "Google", prefix: "google-oauth", save: saveGoogleOAuthClientConfig, clear: clearGoogleOAuthClientConfig, legacy: ["gws/client-id", "gws/secret"] },
])("$provider OAuth client override", ({ prefix, save, clear, legacy }) => {
  it("stores trimmed values and leaves blank fields untouched", async () => {
    const store = vault({ [`${prefix}/client-secret`]: "kept" });
    await save(store.credentials, { clientId: " id ", clientSecret: "  ", brokerUrl: " https://broker " });
    expect(store.contents()).toEqual({
      [`${prefix}/client-id`]: "id",
      [`${prefix}/client-secret`]: "kept",
      [`${prefix}/broker-url`]: "https://broker",
    });
  });

  it("clears the secret on request, even when a new one is also given", async () => {
    const store = vault({ [`${prefix}/client-secret`]: "old", ...Object.fromEntries(legacy.map((key) => [key, "legacy"])) });
    await save(store.credentials, { clearSecret: true, clientSecret: "new" });
    expect(store.contents()).toEqual(legacy.includes("gws/client-id") ? { "gws/client-id": "legacy" } : {});
  });

  it("removes every key, legacy ones included", async () => {
    const keys = [`${prefix}/client-id`, `${prefix}/client-secret`, `${prefix}/broker-url`, ...legacy];
    const store = vault({ ...Object.fromEntries(keys.map((key) => [key, "x"])), unrelated: "y" });
    await clear(store.credentials);
    expect(store.contents()).toEqual({ unrelated: "y" });
  });

  it("does nothing against a read-only store", async () => {
    const store = vault({ [`${prefix}/client-id`]: "x" }, false);
    await save(store.credentials, { clientId: "z" });
    await clear(store.credentials);
    expect(store.contents()).toEqual({ [`${prefix}/client-id`]: "x" });
  });
});
