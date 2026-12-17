/**
 * Tests for Bot Mode rich-media paste/staging, clickable deliverable file cards,
 * in-Bot file preview modal (no Agent jump), Host `bot.files.*` RPC + loopback
 * stream, and `bot_present_file` / `sidebar_open` tool isolation.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { Context, Service } from "@deepseek-ai/cordis";
import { ClientSlotsService, SlotRegistry, SlotRoot } from "@qianji/client-slots";
import { Credentials, LlmService, type LlmRequest, type StreamChunk } from "@qianji/llm";
import type { BotFileExportLocalResult, BotFileReadResult, BotFileStageUploadResult } from "@qianji/protocol";
import type { RpcHandler, RpcService } from "@qianji/rpc";
import { Sessions } from "@qianji/session";
import { SystemPrompt } from "@qianji/system-prompt";
import * as toolFs from "@qianji/tool-fs";
import { textOutput, Tools } from "@qianji/tools";
import { Ui } from "@qianji/ui";
import { createExecutionGateway } from "../packages/bot/src/computer/execution-gateway";
import { buildDefaultBotState } from "../packages/bot/src/defaults";
import { buildBotSystemPrompt } from "../packages/bot/src/harness/bot-prompt";
import {
  BOT_NATIVE_TOOL_SCHEMAS,
  executeBotNativeTool,
  type BotNativeToolsHost,
} from "../packages/bot/src/harness/bot-tools";
import * as botPlugin from "../packages/bot/src/index";
import { createHost, type Host } from "../packages/host/src/host";
import { WebServer } from "../packages/host/src/web-server";
import { BOT_VIEW_KEYS, loadLazyViews } from "./helpers/lazyViews";
import { BOT_ENTRY_PLUGIN_ID, botModePlugin } from "../src/builtin-plugins/bot-mode";
import { BotChatMessageStream } from "../src/builtin-plugins/bot-mode/BotChatMessageStream";
import { filterVisibleBotMessages } from "../src/builtin-plugins/bot-mode/botChatMessageFilter";
import {
  BotComposerAttachmentStrip,
  convertDataUrlsToBotAttachments,
  convertFilesToBotAttachments,
  type BotRpcCaller,
  extractRichPastePayload,
  MAX_BOT_IMAGE_BYTES,
} from "../src/builtin-plugins/bot-mode/botComposerAttachments";
import {
  extractBotTurnDeliverables,
  parseCsvPreviewRows,
  stripLocalMarkdownImages,
} from "../src/builtin-plugins/bot-mode/botDeliverableFiles";
import {
  botDataStore,
  botUiStore,
  FALLBACK_BOT_SNAPSHOT,
  INITIAL_BOT_UI_STATE,
  openBotFilePreview,
  patchBotUi,
} from "../src/builtin-plugins/bot-mode/botStore";
import { coreShellPlugin } from "../src/builtin-plugins/core-shell";
import { registerFrontendServices } from "../src/kernel/services";

const VALID_TOKEN = "placeholder_bot_files_key_0123456789abcdef";
const SAMPLE_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

class SpyRpc extends Service implements RpcService {
  static provide = "rpc";
  private readonly handlers = new Map<string, RpcHandler>();
  constructor(ctx: Context) {
    super(ctx, "rpc");
  }
  around(): () => void { return () => undefined; }
  method(name: string, handler: RpcHandler): () => void {
    this.handlers.set(name, handler);
    return () => {
      if (this.handlers.get(name) === handler) this.handlers.delete(name);
    };
  }
  methods(): string[] {
    return ["initialize", ...this.handlers.keys()];
  }
  broadcast(): void {
    // noop
  }
  async invoke<T>(name: string, params: unknown = {}): Promise<T> {
    const fn = this.handlers.get(name);
    if (!fn) throw new Error(`RPC method not registered: ${name}`);
    return (await fn(params, { signal: new AbortController().signal, notify: () => undefined })) as T;
  }
}

async function startMockBoxBackend() {
  const files = new Map<string, Buffer>([
    ["/workspace/report.md", Buffer.from("# 季度报告\n核心指标同比增长 28%。", "utf8")],
    ["/workspace/metrics.csv", Buffer.from('name,score\n"Alpha, Inc",98\nBeta,91', "utf8")],
    ["/workspace/chart.png", Buffer.from(SAMPLE_PNG_B64, "base64")],
  ]);
  const staged = new Map<string, { path: string; chunks: Buffer[] }>();
  const execServer = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/export") {
      const data = files.get(url.searchParams.get("path") ?? "");
      if (!data) { res.writeHead(404); res.end("Not found"); return; }
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(data.length) });
      res.end(data);
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      if (req.method === "POST" && url.pathname === "/upload-chunk") {
        const id = url.searchParams.get("uploadId") ?? "";
        const cur = staged.get(id) ?? { path: url.searchParams.get("path") ?? "/workspace/uploaded.bin", chunks: [] };
        if (raw.length > 0) cur.chunks.push(raw);
        staged.set(id, cur);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      const body = raw.length > 0 ? (JSON.parse(raw.toString("utf8")) as Record<string, unknown>) : {};
      if (url.pathname === "/upload-commit") {
        const id = String(body.uploadId ?? "");
        const rec = staged.get(id);
        if (!rec) { res.writeHead(404); res.end("Not found"); return; }
        const merged = Buffer.concat(rec.chunks);
        const sha256 = createHash("sha256").update(merged).digest("hex");
        files.set(rec.path, merged);
        staged.delete(id);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, bytes: merged.length, sha256 }));
        return;
      }
      if (url.pathname === "/read") {
        const data = files.get(String(body.path ?? ""));
        if (!data) { res.writeHead(404); res.end("Not found"); return; }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ content: data.toString("utf8"), truncated: false, size: data.length }));
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });
  });
  const noopServer = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => execServer.listen(0, "127.0.0.1", resolve));
  await new Promise<void>((resolve) => noopServer.listen(0, "127.0.0.1", resolve));
  const execPort = (execServer.address() as AddressInfo).port;
  const noopPort = (noopServer.address() as AddressInfo).port;
  return {
    files,
    ports: { exec: execPort, windows: noopPort, desktop: noopPort },
    close: async () => {
      await Promise.all([
        new Promise<void>((resolve) => execServer.close(() => resolve())),
        new Promise<void>((resolve) => noopServer.close(() => resolve())),
      ]);
    },
  };
}

describe("Bot Mode rich-media paste, clickable deliverable file cards & in-Bot preview", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    botUiStore.set(INITIAL_BOT_UI_STATE);
    botDataStore.set(FALLBACK_BOT_SNAPSHOT);
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("extracts rich clipboard media payloads while preserving Word/Excel formatted text paste", () => {
    const pngFile = new File([Buffer.from(SAMPLE_PNG_B64, "base64")], "screenshot.png", { type: "image/png" });
    const pdfFile = new File([Buffer.from("%PDF-1.4\n")], "brief.pdf", { type: "application/pdf" });
    const mp4File = new File([new Uint8Array([0, 0, 0, 24])], "demo.mp4", { type: "video/mp4" });
    const mp3File = new File([new Uint8Array([73, 68, 51])], "voice.mp3", { type: "audio/mpeg" });
    const docxFile = new File([new Uint8Array([80, 75, 3, 4])], "proposal.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });

    const imgRes = extractRichPastePayload({ files: [pngFile], types: ["Files"], getData: () => "" });
    expect(imgRes.kind).toBe("files");
    if (imgRes.kind === "files") expect(imgRes.files).toHaveLength(1);

    const mediaRes = extractRichPastePayload({
      items: [pdfFile, mp4File, mp3File, docxFile].map((f) => ({ kind: "file", type: f.type, getAsFile: () => f })),
      types: ["Files"],
      getData: () => "",
    });
    expect(mediaRes.kind).toBe("files");
    if (mediaRes.kind === "files") {
      expect(mediaRes.files.map((f) => f.name)).toEqual(["brief.pdf", "demo.mp4", "voice.mp3", "proposal.docx"]);
    }

    expect(
      extractRichPastePayload({
        files: [pngFile],
        types: ["Files", "text/plain"],
        getData: (fmt) => (fmt === "text/plain" ? "screenshot.png" : ""),
      }).kind,
    ).toBe("files");
    expect(
      extractRichPastePayload({
        files: [new File([Buffer.from(SAMPLE_PNG_B64, "base64")], "image.png", { type: "image/png" })],
        types: ["text/plain", "text/rtf", "Files"],
        getData: (fmt) => (fmt === "text/plain" ? "季度预算汇总表" : ""),
      }),
    ).toEqual({ kind: "none" });

    const htmlRes = extractRichPastePayload({
      files: [],
      types: ["text/html"],
      getData: (fmt) => (fmt === "text/html" ? `<img src="data:image/png;base64,${SAMPLE_PNG_B64}" />` : ""),
    });
    expect(htmlRes.kind).toBe("data-urls");
    if (htmlRes.kind === "data-urls") expect(htmlRes.dataUrls[0]).toContain("data:image/png;base64,");
  });

  it("stages pasted files via bot.files.stageUpload, enforces size caps, and renders composer thumbnails & chips", async () => {
    const stagedCalls: Array<Record<string, unknown>> = [];
    const mockRpc = {
      call: async <T,>(method: string, params?: Record<string, unknown>): Promise<T> => {
        expect(method).toBe("bot.files.stageUpload");
        stagedCalls.push(params ?? {});
        const fileName = String(params?.fileName ?? "upload.bin");
        return {
          path: `/workspace/uploads/${fileName}`,
          localPath: `C:\\bot-workspace\\uploads\\${fileName}`,
          fileName,
          mimeType: String(params?.mimeType ?? "application/octet-stream"),
          size: 42,
        } as T;
      },
    } as unknown as BotRpcCaller;
    const errors: string[] = [];
    const attachments = await convertFilesToBotAttachments(
      [
        new File([Buffer.from(SAMPLE_PNG_B64, "base64")], "shot.png", { type: "image/png" }),
        new File([Buffer.from("%PDF-1.4\nhello")], "deck.pdf", { type: "application/pdf" }),
        new File([new Uint8Array([1, 2, 3, 4])], "clip.mp4", { type: "video/mp4" }),
        new File([new Uint8Array(MAX_BOT_IMAGE_BYTES + 16)], "huge.png", { type: "image/png" }),
      ],
      { rpcService: mockRpc, onError: (msg) => errors.push(msg) },
    );

    expect(stagedCalls).toHaveLength(3);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("12 MB");
    expect(attachments.map((a) => [a.kind, a.path])).toEqual([
      ["image", "/workspace/uploads/shot.png"],
      ["file", "/workspace/uploads/deck.pdf"],
      ["file", "/workspace/uploads/clip.mp4"],
    ]);
    expect(attachments[0]?.data).toBe(SAMPLE_PNG_B64);

    const fromData = await convertDataUrlsToBotAttachments([`data:image/png;base64,${SAMPLE_PNG_B64}`], { rpcService: mockRpc });
    expect(fromData[0]?.kind).toBe("image");

    const stripHtml = renderToStaticMarkup(
      createElement(BotComposerAttachmentStrip, { attachments, stagingCount: 1, onRemove: () => undefined }),
    );
    expect(stripHtml).toContain('data-testid="bot-composer-image-thumb"');
    expect(stripHtml).toContain('data-testid="bot-composer-file-chip"');
    expect(stripHtml).toContain("deck.pdf");
    expect(stripHtml).toContain("clip.mp4");
    expect(stripHtml).toContain("正在准备附件");
  });

  it("extracts deliverable file cards, renders them in Bot chat, and previews files in-Bot without jumping to Agent mode", async () => {
    const turnCalls = [
      { name: "bot_present_file", args: { path: "/workspace/q4-report.md", title: "Q4 复盘报告", description: "含营收图表" } },
      { name: "write", args: { path: "/workspace/data.csv" } },
      { name: "edit", args: { path: "/workspace/SKILL.md" } },
      { name: "write", args: { path: "/workspace/SOUL.md" } },
      { name: "write", args: { path: "/workspace/MEMORY.md" } },
      { name: "write", args: { path: "/workspace/.env" } },
      { name: "write", args: { path: "/tmp/scratch.txt" } },
      { name: "write", args: { path: "/workspace/failed.md" }, isError: true },
      { name: "write", args: { path: "/workspace/running.md" }, running: true },
      { name: "copy_from_box", args: { boxPath: "/workspace/slides.pdf", localPath: "/workspace/out/slides.pdf" } },
    ];
    const finalProse = [
      "已为你生成 [交互看板](/workspace/dashboard.html) 和图片：",
      "![走势图](/workspace/chart.png)",
      "![外链图](https://example.com/logo.png)",
      "完整日志位于 `/workspace/summary.json`。",
    ].join("\n");

    const deliverables = extractBotTurnDeliverables([{ toolCalls: turnCalls }], finalProse) ?? [];
    expect(deliverables.map((d) => d.path)).toEqual([
      "/workspace/q4-report.md", "/workspace/data.csv", "/workspace/out/slides.pdf",
      "/workspace/dashboard.html", "/workspace/chart.png", "/workspace/summary.json",
    ]);
    expect(deliverables[0]?.title).toBe("Q4 复盘报告");
    expect(deliverables[0]?.description).toBe("含营收图表");

    const cleanedMd = stripLocalMarkdownImages(finalProse);
    expect(cleanedMd).not.toContain("/workspace/chart.png");
    expect(cleanedMd).toContain("https://example.com/logo.png");
    expect(parseCsvPreviewRows('col1,col2\n"a,b","c""d"\n1,2')).toEqual([["col1", "col2"], ["a,b", 'c"d'], ["1", "2"]]);

    const visible = filterVisibleBotMessages(
      [
        { id: "u1", role: "user", content: "生成报告" },
        { id: "a1", role: "assistant", content: "正在写文件…", toolCalls: turnCalls },
        { id: "a2", role: "assistant", content: finalProse },
      ],
      false,
    );
    const noop = () => undefined;
    const streamHtml = renderToStaticMarkup(
      createElement(BotChatMessageStream, {
        isMain: true, topTitle: "聊天", isHydratingHistory: false, isEmptyChat: false, isStreaming: false,
        showTrailingThinking: false, visibleMessages: visible, embeddedTasks: [], runtimeError: null,
        reactedIds: {}, moreMsgId: null, onToggleReaction: noop, onQuote: noop, onToggleMore: noop,
        onCloseMore: noop, onCopy: noop, onBranchSideChat: noop, onOpenInWorkbench: noop,
        onSelectQuickOption: noop, onTriggerHandoff: noop, onOpenModels: noop, onOpenFile: noop,
      }),
    );
    expect(streamHtml).toContain('data-testid="bot-file-card"');
    expect(streamHtml).toContain("Q4 复盘报告");
    expect(streamHtml).toContain("dashboard.html");

    const root = new Context();
    const registry = new SlotRegistry();
    await root.plugin(ClientSlotsService, registry);
    await registerFrontendServices(root, { shortcutTarget: null });
    const shellFiber = await root.plugin(coreShellPlugin);
    const botFiber = await root.plugin(botModePlugin);
    await loadLazyViews(registry, BOT_VIEW_KEYS);
    cleanups.push(async () => { await botFiber.dispose(); await shellFiber.dispose(); });
    expect(registry.getFactoryCandidates("bot.stage")[0]?.pluginId).toBe(BOT_ENTRY_PLUGIN_ID);
    root.navigationService.setShellMode("bot");

    openBotFilePreview({ path: "/workspace/q4-report.md", title: "Q4 复盘报告", inlineText: "# Q4 复盘报告\n直接在 Bot 内查看。" });
    const previewHtml = renderToStaticMarkup(createElement(SlotRoot, { registry, ctx: root }));
    expect(root.navigationService.getSnapshot().shellMode).toBe("bot");
    expect(previewHtml).toContain('data-testid="bot-file-preview-modal"');
    expect(previewHtml).toContain("Q4 复盘报告");
    expect(previewHtml).not.toContain("在 Agent 工作台中打开");

    patchBotUi({
      modal: "doc-preview",
      activeDoc: {
        id: "doc-1", name: "weekly.md", path: "/workspace/weekly.md", sizeLabel: "2 KB",
        updatedLabel: "刚刚", updatedAt: Date.now(), content: "# 周报\n进展顺利。",
      },
    });
    const docHtml = renderToStaticMarkup(createElement(SlotRoot, { registry, ctx: root }));
    expect(root.navigationService.getSnapshot().shellMode).toBe("bot");
    expect(docHtml).toContain('data-testid="bot-file-preview-modal"');
    expect(docHtml).toContain("weekly.md");
    expect(docHtml).not.toContain("在 Agent 工作台中打开");

    patchBotUi({
      modal: "space-detail",
      activeSpace: {
        id: "sp-1", title: "产品规划", description: "核心路线",
        metricBadge: "3 项进展", updatedLabel: "刚刚", updatedAt: Date.now(),
      },
    });
    expect(renderToStaticMarkup(createElement(SlotRoot, { registry, ctx: root }))).toContain("在 Agent 工作台中打开");
  });

  it("serves bot.files.* RPC across box & local workspace, enforces local-path-guard, and isolates bot_present_file / sidebar_open", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "qj-bot-files-rpc-"));
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
    const backend = await startMockBoxBackend();
    cleanups.push(() => backend.close());
    const gw = createExecutionGateway({ token: VALID_TOKEN, ports: backend.ports });
    const gwAddr = await gw.start(0, "127.0.0.1");
    cleanups.push(() => gw.close());

    const host: Host = createHost({
      version: "0.4.0-test",
      dataDir,
      plugins: [
        [SpyRpc],
        [WebServer, { pageOrigins: ["http://localhost:1420"] }],
        [Credentials, { file: join(dataDir, "credentials.json") }],
        [Sessions], [SystemPrompt], [LlmService], [Ui], [Tools], [toolFs],
        [botPlugin, { dataDir, displayName: "千机文件测试" }],
      ],
    });
    await host.start();
    await host.ctx.webServer.listen(0);
    cleanups.push(() => host.stop());

    const rpc = host.ctx.rpc as unknown as SpyRpc;
    const snap = await rpc.invoke<{ mainSessionId: string; botCwd: string }>("bot.getSnapshot", {});
    await rpc.invoke("bot.computer.executionNode.save", {
      enabled: true, name: "Test Box", url: `http://127.0.0.1:${gwAddr.port}`, privateNetwork: true, token: VALID_TOKEN,
    });

    const staged = await rpc.invoke<BotFileStageUploadResult>("bot.files.stageUpload", {
      fileName: "sample.pdf", mimeType: "application/pdf", dataBase64: Buffer.from("%PDF-1.4\nmock").toString("base64"),
    });
    expect(staged.path).toMatch(/^\/workspace\/uploads\/\d+-sample\.pdf$/);
    expect(existsSync(staged.localPath)).toBe(true);
    expect(backend.files.has(staged.path)).toBe(true);

    const boxMd = await rpc.invoke<BotFileReadResult>("bot.files.read", { path: "/workspace/report.md" });
    expect(boxMd.location).toBe("box");
    expect(boxMd.text).toContain("同比增长 28%");

    const boxPng = await rpc.invoke<BotFileReadResult>("bot.files.read", { path: "/workspace/chart.png" });
    expect(boxPng.location).toBe("box");
    expect(boxPng.dataBase64).toBe(SAMPLE_PNG_B64);
    expect(boxPng.previewUrl).toContain("/bot-files/");
    if (boxPng.previewUrl) {
      const resp = await fetch(boxPng.previewUrl);
      expect(resp.status).toBe(200);
      expect(resp.headers.get("content-type")).toBe("image/png");
      expect(Buffer.from(await resp.arrayBuffer()).toString("base64")).toBe(SAMPLE_PNG_B64);
    }

    writeFileSync(join(snap.botCwd, "local-note.md"), "# 本地笔记\n安全可读", "utf8");
    const localRead = await rpc.invoke<BotFileReadResult>("bot.files.read", { path: "local-note.md" });
    expect(localRead.location).toBe("local");
    expect(localRead.text).toContain("安全可读");

    writeFileSync(join(dataDir, "secrets.dat"), "top-secret", "utf8");
    await expect(rpc.invoke("bot.files.read", { path: join(dataDir, "secrets.dat") })).rejects.toThrow();

    const exportDir = mkdtempSync(join(tmpdir(), "qj-bot-export-"));
    cleanups.push(() => rmSync(exportDir, { recursive: true, force: true }));
    const exportDest = join(exportDir, "exported-report.md");
    const exported = await rpc.invoke<BotFileExportLocalResult>("bot.files.exportLocal", {
      path: "/workspace/report.md", destPath: exportDest,
    });
    expect(exported.localPath).toBe(exportDest);
    expect(readFileSync(exportDest, "utf8")).toContain("同比增长 28%");

    expect(BOT_NATIVE_TOOL_SCHEMAS.some((t) => t.name === "bot_present_file")).toBe(true);
    const presentRes = await executeBotNativeTool(
      "bot_present_file",
      { path: "/workspace/report.md", title: "季度报告" },
      { sessionId: snap.mainSessionId, cwd: snap.botCwd, signal: new AbortController().signal },
      {} as BotNativeToolsHost,
    );
    expect(presentRes.isError).not.toBe(true);
    expect(buildBotSystemPrompt({
      displayName: "千机测试",
      soulMarkdown: "# SOUL",
      memoryMarkdown: "# MEMORY",
      state: buildDefaultBotState({ mainSessionId: snap.mainSessionId, defaultCwd: snap.botCwd, displayName: "千机测试" }),
    })).toContain("bot_present_file");

    host.ctx.tools.register({
      name: "sidebar_open",
      description: "Agent workbench sidebar opener",
      parameters: { type: "object", properties: { path: { type: "string" } } },
      execute: async () => textOutput("opened in agent sidebar"),
    });
    const seenToolNames: string[][] = [];
    host.ctx.llm.registerAdapter(
      { id: "mock-bot", name: "MockBot", api: "mock", baseUrl: "http://mock" },
      {
        async *stream(req: LlmRequest): AsyncIterable<StreamChunk> {
          seenToolNames.push((req.tools ?? []).map((t) => t.name));
          yield { type: "text-delta", index: 0, text: "好的，已为你准备好文件。" };
          yield { type: "usage", usage: { inputTokens: 8, outputTokens: 8 } };
          yield { type: "finish", reason: "stop" };
        },
      },
    );
    const session = await host.ctx.sessions.get(snap.mainSessionId);
    expect(session).toBeDefined();
    if (session) {
      session.setModel({ provider: "mock-bot", model: "mock-v1" });
      host.ctx.botHarness?.prompt(session, [{ type: "text", text: "给我看报告" }]);
      await host.ctx.botHarness?.idle(snap.mainSessionId);
    }
    expect(seenToolNames.length).toBeGreaterThan(0);
    expect(seenToolNames[0]).toContain("bot_present_file");
    expect(seenToolNames[0]).not.toContain("sidebar_open");
  });
});
