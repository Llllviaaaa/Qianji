import type { Context } from "@deepseek-ai/cordis";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { verifyPluginDirectory } from "../packages/host/src/plugin-verify.ts";
import { apply, Preview } from "../plugins/session-export/client.tsx";
import { renderDocument } from "../plugins/session-export/html.ts";
import {
  collectTranscript, lastCompleteReply, protectText, sameTranscript, selectTranscript,
} from "../plugins/session-export/transcript.ts";

const open = vi.hoisted(() => vi.fn());
vi.mock("@qianji/client", () => ({ openWorkbenchTab: open, useSessionState: () => undefined }));

const stamp = Date.UTC(2026, 11, 12, 4, 0, 0);
const user = (content: string) => ({ role: "user", content, timestamp: stamp });
const assistant = (content: string) => ({ role: "assistant", content, timestamp: stamp + 5000 });

describe("独立会话 HTML 导出", () => {
  it("bundles a client-only plugin whose two menus and exact local slash command share one pane", async () => {
    const report = await verifyPluginDirectory(resolve("plugins/session-export"));
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    const slots = { register: vi.fn() };
    const menuService = { register: vi.fn() };
    const composerService = { registerSlashInterceptor: vi.fn() };
    apply({ slots, menuService, composerService } as unknown as Context);
    expect(slots.register).toHaveBeenCalledWith("workbench.panes", expect.objectContaining({ key: "session-export" }));
    const menus = menuService.register.mock.calls.map(args => args[0]);
    expect(menus.map(item => item.location)).toEqual(["menubar.file", "thread.more"]);
    for (const menu of menus) {
      expect(menu.when({ sessionFile: null })).toBe(false);
      expect(menu.when({ sessionFile: "active" })).toBe(true);
      menu.onSelect();
    }
    const handle = composerService.registerSlashInterceptor.mock.calls[0][0].onSlashCommand;
    expect(handle("export", "")).toBe(true);
    expect(handle("Export", " HTML ")).toBe(true);
    expect(handle("export", "markdown")).toBe(false);
    expect(handle("export", "html C:/secret")).toBe(false);
    expect(handle("other", "")).toBe(false);
    expect(open.mock.calls).toEqual(Array.from({ length: 4 }, () => ["session-export"]));
  });

  it("allowlists user text and final answers, separating attachment-only turns without copying process details", () => {
    const fixture = [
      null, { role: "system", content: "private-system" },
      { ...user("> private-quote\n\n[已关联连接器上下文: private-connector]\n问题\n\n附加的本地文件：\n- private.pdf: /private/a.pdf"),
        images: [{ data: "private-image" }], entryId: "private-id" },
      { ...user("private-meta"), isMeta: true },
      assistant("private-note"),
      { ...assistant("private-narration"), toolCalls: [{ id: "private-call", result: "private-result" }] },
      { role: "toolResult", content: "private-output" },
      { role: "notice", content: "private-notice" },
      { role: "terminal", content: "private-terminal" },
      { ...assistant("<think>private-outer<think>private-thought</think>private-tail</think>最终答复"), thinking: "private-thinking", workSteps: ["private-step"] },
      { ...user("附加的本地文件：\n- hidden.pdf: /private/b.pdf"), images: ["private-image"] },
      assistant("第二轮答复"),
      user("未完成"),
      { ...assistant("private-stream"), isStreaming: true },
      { ...assistant("private-abort"), isAborted: true },
      { ...assistant("private-error"), isError: true },
    ];
    const source = collectTranscript("离线阅读", fixture);
    expect(source.turns.map(turn => turn.passages.map(part => part.text))).toEqual([
      ["问题", "最终答复"], ["第二轮答复"], ["未完成"],
    ]);
    expect(JSON.stringify(source)).not.toMatch(/private|hidden\.pdf|toolCalls|thinking|images/);
    expect(renderDocument(source, stamp)).not.toMatch(/private|hidden\.pdf|toolCalls|thinking|images/);
  });

  it("hides nested and unclosed private text, assigned credentials, keys, image data and personal information", () => {
    const raw = [
      "公开<thinking>NO1<analysis>NO2</analysis>NO3</thinking><tool_result>NO4</tool_result>",
      "![NO5](https://NO6/image.png) data:image/png;base64,NO7",
      "-----BEGIN RSA PRIVATE KEY-----\nNO8\n-----END RSA PRIVATE KEY-----",
      "api_key = 'NO9 ABC'", "OPENAI_API_KEY=NO10", "Cookie: a=NO11; session=NO12",
      "Authorization: Bearer NO13", "密码是NO14", "https://name:NO15@test.invalid",
      "邮箱 NO16@example.invalid，电话 13812345678", "sk-1234567890123456789",
      '{"access_token":"NO17"}', "eyJabcdef.NO18.NO19", "C:\\Users\\NO20\\notes",
      "pass\u200bword=NO22", "<reasoning>NO21",
    ].join("\n");
    const output = protectText(raw);
    expect(output).toContain("公开");
    expect(output).toContain("[已隐藏]");
    expect(output).not.toMatch(/NO\d|sk-123|13812345678/);
  });

  it("escapes markup everywhere with a restrictive CSP, a static table of contents and print styles", () => {
    const attack = '</title><script>doBad("x")</script><a href="javascript:bad">click</a>';
    const code = "\x60\x60\x60html\n</pre><iframe src='bad'></iframe>\n\x60\x60\x60";
    const source = collectTranscript(attack, [user(attack), assistant(code), user("下一轮 & 注释")]);
    const html = renderDocument(source, stamp);
    expect(html).toContain('<html lang="zh-CN">');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("script-src 'none'");
    expect(html).toContain("@media print");
    expect(html).toContain("&lt;/title&gt;&lt;script&gt;");
    expect(html).toContain("<pre><code>&lt;/pre&gt;&lt;iframe");
    expect(html).toContain("&amp; 注释");
    expect(html).toContain('href="#turn-2"');
    expect(html).toContain('id="turn-2"');
    expect(html).toContain("2026");
    expect(html).not.toMatch(/<(?:iframe|script|object|img|link|form)\b|<a href="(?!#)/i);
    const page = renderToStaticMarkup(<Preview source={source} />);
    expect(page).toContain("&lt;script&gt;");
    expect(page).not.toContain("<script>");
    expect(page).toContain("下载 HTML");
  });

  it("cannot leak excluded questions through a generated title, navigation or source, and hides literal matches in every passage", () => {
    const source = collectTranscript("已删提问 机密.*", [user("已删提问"), assistant("已删回复"), user("保留 机密.*"), assistant("确认 机密.*")]);
    const masked = selectTranscript(source, new Set(), ["机密.*"]);
    expect(masked.title).toBe("已删提问 [已隐藏]");
    const selected = selectTranscript(masked, new Set([1]), []);
    const html = renderDocument(selected, stamp);
    expect(html).not.toMatch(/机密|已删|turn-2/);
    expect(html).toContain("确认 [已隐藏]");
    expect(html).toContain("保留 [已隐藏]");
    expect(source.turns[1].passages[0].text).toBe("保留 机密.*");
    expect(sameTranscript(source, structuredClone(source))).toBe(true);
    expect(sameTranscript(source, masked)).toBe(false);
    expect(sameTranscript(source, selected)).toBe(false);
    expect(sameTranscript(source, { ...source, title: "renamed" })).toBe(false);
  });

  it("shares only the last complete selected reply, without prompts, a generated title or source numbering", () => {
    const source = collectTranscript("内部标题", [
      user("内部初稿"), assistant("内部第一版"), user("内部提问"), assistant("定稿 <正文> 代号"),
      user("内部改稿"), assistant("内部已排除"),
      user("内部未完"), { ...assistant("内部截断"), stopReason: "length" },
      user("内部取消"), { ...assistant("内部中止"), isAborted: true },
      user("内部工具"), { ...assistant("内部进度"), stopReason: "toolUse" },
    ]);
    const selected = selectTranscript(source, new Set([3]), ["代号"]);
    const reply = lastCompleteReply(selected);
    expect(reply.turns).toEqual([{ number: 1, passages: [
      { role: "assistant", timestamp: stamp + 5000, text: "定稿 <正文> [已隐藏]" },
    ] }]);
    const html = renderDocument(reply, stamp);
    expect(html).toContain("<title>千机回复</title>");
    expect(html).toContain("定稿 &lt;正文&gt; [已隐藏]");
    expect(html).not.toMatch(/内部|代号|<nav|<time|turn-\d|轮对话/);
    const remasked = renderDocument(selectTranscript(reply, new Set(), ["定稿"]), stamp);
    expect(remasked).not.toMatch(/定稿|<nav|<time|turn-\d/);
    expect(lastCompleteReply(selectTranscript(selected, new Set([1, 2]), [])).turns).toHaveLength(0);
    expect(renderDocument(source, stamp)).toContain("内部截断");
    expect(sameTranscript(collectTranscript("", [assistant("文本")]),
      collectTranscript("", [{ ...assistant("文本"), stopReason: "length" }]))).toBe(false);
  });

  it("does not expose save controls during streaming or without text, and paginates long conversations", () => {
    const source = collectTranscript("长对话", Array.from({ length: 14 }, (_, i) => user("问题" + i)));
    const first = renderToStaticMarkup(<Preview source={source} />);
    expect(first).toContain("下一页");
    expect(first).not.toContain("问题13");
    const pending = renderToStaticMarkup(<Preview source={source} pending />);
    expect(pending).not.toMatch(/下载 HTML|问题1|复制源码/);
    const empty = renderToStaticMarkup(<Preview source={collectTranscript("空", [user("")])} />);
    expect(empty).not.toMatch(/下载 HTML|复制源码/);
  });
});
