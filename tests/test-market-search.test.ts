import { describe, expect, it, vi } from "vitest";
import { localMarketSearch, rankMarketPlugins, type PluginMarketItem } from "@qianji/protocol";
import { refineMarketResults } from "../src/lib/pluginMarketModel";
import { readPluginSearchResult, slashReply } from "../src/lib/pluginSearchReply";

const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../src/lib/harnessRuntime", () => ({ harnessRuntimes: { call } }));

function item(id: string, category: string, keywords: string[], extras?: Partial<PluginMarketItem>): PluginMarketItem {
  return {
    id, name: id, category, keywords, description: keywords.join("、"), status: "available",
    targets: ["agent"], capabilities: [], kind: "market", sourceUrl: "https://hidden.invalid/source",
    author: "author", version: "1.0.0", compatibility: "any", ...extras,
  };
}
const notes = item("notes", "效率", ["笔记"], { sourceId: "custom-secret", revision: "hidden-hash" });
const cleanup = item("cleaner", "文本", ["去重", "JSON"], { capabilities: ["逐行去重并清除空行"] });
const diagrams = item("diagrams", "开发", ["Mermaid"]);
const catalog = [notes, cleanup, diagrams, item("midnight", "主题", ["护眼"], { kind: "theme" })];

describe("market search", () => {
  it("matches intent, fuzzy English and full-width keywords, and retains exact matches first", () => {
    expect(localMarketSearch(catalog, "帮我把重复的行删掉")).toEqual([cleanup]);
    expect(localMarketSearch(catalog, "能不能随手记下待办？")).toEqual([notes]);
    expect(localMarketSearch(catalog, "想换个暗色皮肤")[0]?.id).toBe("midnight");
    expect(localMarketSearch(catalog, "帮我画出流程图")).toEqual([diagrams]);
    expect(localMarketSearch(catalog, "Meramid")).toEqual([diagrams]);
    expect(localMarketSearch(catalog, "ＪＳＯＮ")).toEqual([cleanup]);
    expect(localMarketSearch(catalog, "json Bot")).toEqual([]);
    expect(localMarketSearch(catalog, "语音翻译")).toEqual([]);
    const literal = item("extra", "其它", ["重复行"]);
    expect(localMarketSearch([...catalog, literal], "重复行")).toEqual([literal, cleanup]);
    expect(localMarketSearch(catalog, "  ")).toEqual(catalog);
  });

  it("ranks a declared synonym above a literal fragment in an unrelated feature description", () => {
    const flow = item("flow", "效率", ["工作流"], { capabilities: ["分步运行可重复工作流"] });
    for (const list of [[flow, cleanup], [cleanup, flow]]) {
      expect(localMarketSearch(list, "帮我把重复的行删掉")[0]).toBe(cleanup);
      expect(localMarketSearch(list, "可重复工作流")[0]).toBe(flow);
    }
  });

  it("recommends compatible alternatives by favorites or installation, grounding reasons in the catalog", () => {
    const blocked = { ...cleanup, status: "blocked" } as const;
    const existing = item("tasks", "效率", ["里程碑"], { status: "installed" });
    const result = rankMarketPlugins([blocked, diagrams, existing, notes], "", { recommend: true });
    expect(result[0].item).toEqual(notes);
    expect(result[0].reason).toContain("安装的「tasks」");
    expect(result.map(match => match.item)).not.toContain(blocked);
    const saved = rankMarketPlugins([diagrams, notes], "", { recommend: true, favorites: ["notes"], limit: 1 });
    expect(saved).toHaveLength(1);
    expect(saved[0].item).toEqual(notes);
    expect(saved[0].reason).toContain("收藏");
  });

  it("never sends a model query during local matching, and only sends projected fields when explicitly asked", async () => {
    const local = rankMarketPlugins(catalog, "备忘录");
    expect(call).not.toHaveBeenCalled();
    call.mockResolvedValueOnce({ text: "[1,1]" });
    const matches = await refineMarketResults(catalog, local, "备忘录", "search", { provider: "script", id: "model" });
    expect(matches).toEqual(local);
    expect(call).toHaveBeenCalledWith("llm.complete", expect.objectContaining({
      provider: "script", model: "model", prompt: expect.stringContaining("备忘录"),
    }), { timeoutMs: 20_000 });
    expect(call.mock.calls[0][1].prompt).not.toMatch(/hidden|custom-secret|sourceUrl|installedVersion/);
  });

  it.each(["[]", "[1,65]", "[1.5]", "not JSON", '["https://example.org"]'])("rejects invalid model choice %s", async text => {
    call.mockResolvedValueOnce({ text });
    await expect(refineMarketResults(catalog, [], "备忘录", "search", null)).rejects.toThrow();
  });

  it("renders only validated command payloads and preserves ordinary slash output", () => {
    const raw = JSON.stringify({ type: "qianji-plugin-search", matches: [{ ...notes, reason: "匹配备忘录" }] });
    expect(slashReply("other", raw, "x")).toEqual({ content: raw });
    const response = slashReply("find-plugin", raw, "x");
    const card = response.toolCalls?.[0];
    if (!card) throw new Error("Missing card");
    expect(readPluginSearchResult(card)?.matches[0]).toMatchObject({ id: notes.id, revision: notes.revision });
    expect(readPluginSearchResult({ ...card, result: raw.slice(0, 42) })).toBeNull();
    expect(readPluginSearchResult({ ...card, running: true })).toBeNull();
    expect(readPluginSearchResult({ ...card, result: raw.replace('"available"', '"unknown"') })).toBeNull();
  });
});
