import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { verifyPluginDirectory } from "../packages/host/src/plugin-verify.ts";
import { TranscriptList } from "../plugins/session-import/client.tsx";
import { archiveMatch } from "../plugins/session-import/library.ts";
import { FILE_LIMIT_MB, handoverText, previewTranscript } from "../plugins/session-import/parser.ts";

// Synthetic fixtures only. No reads from users' Claude, Codex or Pi directories.
function fixture(...rows: unknown[]): Blob {
  return new Blob(["\ufeff", rows.map(row => typeof row === "string" ? row : JSON.stringify(row)).join("\r\n")]);
}
function claude(content: unknown) {
  return { type: "user", uuid: "upstream-id", message: { role: "user", content } };
}
function codex(role: string, content: unknown) {
  return { type: "response_item", payload: { type: "message", role, content } };
}
function codexEvent(type: string, message: string) {
  return { type: "event_msg", payload: { type, message } };
}

describe("离线会话导入", () => {
  it("bundles as an independent client page and keeps markup inert", async () => {
    const report = await verifyPluginDirectory(resolve("plugins/session-import"));
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    const preview = await previewTranscript(fixture(claude('<img src="https://example.invalid/private">')));
    const html = renderToStaticMarkup(createElement(TranscriptList, { messages: preview.messages }));
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("<img");
  });

  it("keeps Claude dialogue only, sanitizes before preview, and reports broken rows without echoing them", async () => {
    const preview = await previewTranscript(fixture(
      { ...claude("meta-private"), isMeta: true },
      { ...claude("side-private"), isSidechain: true },
      { ...claude("summary-private"), isCompactSummary: true },
      { ...claude("检查接口 OPENAI_API_KEY=private-key-value"), cwd: "/home/private-user", sessionId: "session-private" },
      "broken line with secret-private",
      { type: "assistant", uuid: "a", message: { role: "assistant", content: [
        { type: "thinking", thinking: "thought-private" },
        { type: "tool_use", name: "write", input: { content: "tool-private" } },
        { type: "text", text: "已定位。联系 owner@example.invalid" },
      ] } },
      { ...claude([{ type: "tool_result", content: "result-private" }]), uuid: "b" },
      { ...claude("<local-command-stdout>stdout-private</local-command-stdout>"), uuid: "c" },
      { ...claude("检查接口 OPENAI_API_KEY=private-key-value") },
    ));
    expect(preview).toMatchObject({ source: "Claude Code", masked: 2, unreadable: 1 });
    expect(preview.messages.map(m => m.role)).toEqual(["user", "assistant"]);
    expect(preview.messages[0].text).toContain("检查接口");
    expect(preview.messages[1].text).toContain("已定位");
    expect(JSON.stringify(preview)).not.toMatch(/private|example|upstream-id/);
  });

  it("excludes Codex system context and tool traffic, avoiding duplicate rollout events but retaining actual repeats", async () => {
    const preview = await previewTranscript(fixture(
      { type: "session_meta", payload: { id: "s", cwd: "private-dir" } },
      codex("developer", "internal-private"),
      codex("user", [{ type: "input_text", text: "# AGENTS.md instructions for /private" },
        { type: "input_text", text: "<environment_context>private" }]),
      codexEvent("user_message", "请检查"),
      codex("user", [{ type: "input_text", text: "请检查" }, { type: "input_image", image_url: "private" }]),
      { type: "response_item", payload: { type: "function_call", name: "write", arguments: "private" } },
      { type: "response_item", payload: { type: "function_call_output", output: "private" } },
      codex("assistant", [{ type: "output_text", text: "已检查" }]),
      codexEvent("agent_message", "已检查"),
      codex("user", "请检查"),
    ));
    expect(preview.source).toBe("Codex");
    expect(preview.messages).toEqual([
      { role: "user", text: "请检查" }, { role: "assistant", text: "已检查" }, { role: "user", text: "请检查" },
    ]);
    const legacy = await previewTranscript(fixture(codexEvent("user_message", "问题"), codexEvent("agent_message", "回答")));
    expect(legacy.messages.map(m => m.text)).toEqual(["问题", "回答"]);
  });

  it("handles Pi / OMP files and finds the assistant reply in a full-text query", async () => {
    const preview = await previewTranscript(fixture(
      { type: "title", title: "private" }, { type: "session", version: 3, id: "session-private" },
      { type: "message", id: "a", message: { role: "user", content: "测试报告" } },
      { type: "message", id: "b", message: { role: "toolResult", content: "private" } },
      { type: "message", id: "c", message: { role: "assistant", content: [
        { type: "toolCall", arguments: "private" }, { type: "text", text: "Check-Lint 还未执行" },
      ] } },
    ));
    const archive = { ...preview, saved: 123 };
    expect(archiveMatch(archive, "lint")).toMatchObject({
      source: "Pi / OMP", title: "测试报告", index: 1, count: 2, excerpt: "Check-Lint 还未执行",
    });
    expect(archiveMatch(archive, "private")).toBeUndefined();
    const exported = handoverText(preview);
    expect(exported).toContain("会话交接记录");
    expect(exported).toContain("1. 用户\n测试报告");
    expect(exported).toContain("2. 助手\nCheck-Lint 还未执行");
    expect(exported).not.toContain("private");
  });

  it("masks common environment credentials, home names, cookies and key blocks in plaintext", async () => {
    const preview = await previewTranscript(fixture(claude([
      "Authorization: Bearer hidden-secret-value",
      "password='hidden phrase' SECRET_TOKEN=hidden-value",
      '{"api_key":"hidden key"}',
      "sk-ant-" + "z".repeat(30),
      "Cookie: session=hidden-session; token=hidden-cookie",
      "https://hidden:hidden@example.invalid/?access_token=hidden",
      "-----BEGIN OPENSSH PRIVATE KEY-----\nhidden-pem\n-----END OPENSSH PRIVATE KEY-----",
      "/home/hidden/app C:\\Users\\hidden\\app /Users/hidden/app",
      "保留正常文本。",
    ].join("\n"))));
    expect(preview.masked).toBe(1);
    expect(preview.messages[0].text).toContain("保留正常文本。");
    expect(handoverText(preview)).not.toMatch(/hidden|sk-ant-/);
  });

  it("identifies identical sanitized dialogue regardless of filenames, metadata, CRLF and malformed records", async () => {
    const a = await previewTranscript(fixture(claude("同一主题\nsecret=foo")));
    const b = await previewTranscript(fixture("broken", { ...claude("同一主题\r\nsecret=bar"), uuid: "other" }));
    const c = await previewTranscript(fixture(claude("不同主题")));
    expect(a.id).toMatch(/^[a-f0-9]{64}$/);
    expect(b.id).toBe(a.id);
    expect(c.id).not.toBe(a.id);
  });

  it("rejects mixed formats, invalid UTF-8, tool-only, malformed and oversized files without leaking content", async () => {
    await expect(previewTranscript(fixture(claude("a"), codex("assistant", "b")))).rejects.toThrow("多种对话格式");
    await expect(previewTranscript(new Blob([Uint8Array.of(0xff, 0xfe)]))).rejects.toThrow("UTF-8");
    await expect(previewTranscript(fixture("private broken data", { type: "tool", text: "private" }))).rejects.toThrow("没有找到");
    await expect(previewTranscript({ size: FILE_LIMIT_MB * 1024 * 1024 + 1 } as Blob)).rejects.toThrow("文件超过");
  });
});
