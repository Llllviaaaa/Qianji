import { isWebSearchTool, webSearchQuery, webSearchSources } from "../src/lib/webAccess.ts";
import { test } from "vitest";

test("web access", async () => {
  function assert(condition: unknown, message: string): void {
    if (!condition) throw new Error(message);
  }

  assert(isWebSearchTool("web_search"), "web search was not recognised");
  assert(isWebSearchTool("grok_search"), "Grok search was not recognised");
  assert(isWebSearchTool("mcp__research__web_search"), "MCP web search was not recognised");
  assert(!isWebSearchTool("search"), "generic file search was misclassified as web search");
  assert(!isWebSearchTool("read"), "non-web tool was misclassified");
  assert(webSearchQuery({ query: "Pi Desktop" }) === "Pi Desktop", "query was not extracted");
  assert(
    webSearchQuery({ search_query: [{ q: "Codex search UI" }] }) === "Codex search UI",
    "nested search query was not extracted",
  );
  const sources = webSearchSources({
    citations: [
      { title: "OpenAI Docs", url: "https://developers.openai.com/codex" },
      { title: "Duplicate", url: "https://developers.openai.com/codex" },
    ],
  });
  assert(sources.length === 1 && sources[0].title === "OpenAI Docs", "structured sources were not deduplicated");
  const fallbackSources = webSearchSources(undefined, "Source: https://example.com/search?q=codex");
  assert(fallbackSources[0]?.url === "https://example.com/search?q=codex", "result URL fallback failed");
});
