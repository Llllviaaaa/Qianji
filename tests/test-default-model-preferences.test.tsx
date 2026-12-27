import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DefaultPreferencesCard } from "../src/components/models/DefaultPreferencesCard";
import { summaryFromHost, type ProviderSummary } from "../src/lib/harnessProviders";
import { DEFAULT_SETTINGS } from "../src/types";

const saved = {
  api: "openai-compat" as const, id: "local", name: "Local Server",
  baseUrl: "http://127.0.0.1:11434/v1", keySource: "none" as const,
  models: [{ id: "local-m", name: "My Model" }],
};
function card(entry: ProviderSummary, hidden: string[] = []) {
  return renderToStaticMarkup(
    <DefaultPreferencesCard
      providers={[entry]} hidden={new Set(hidden)}
      form={{ ...DEFAULT_SETTINGS, provider: "local", model: "local-m" }} update={vi.fn()}
    />,
  );
}

describe("default model picker", () => {
  it.each(["none", "stored", "environment"] as const)("keeps the selected model for key source %s", keySource => {
    const page = card(summaryFromHost({ ...saved, keySource }, []), ["local/local-m"]);
    expect(page).toContain("My Model");
    expect(page).toContain("Local Server");
    expect(page).not.toContain("models-combo-trigger warning");
  });

  it("flags a removed model even when the same provider still has a credential", () => {
    const page = card(summaryFromHost({ ...saved, keySource: "stored", models: [{ id: "new-m" }] }, []));
    expect(page).toContain("models-combo-trigger warning");
    expect(page).toContain("local-m");
  });
});
