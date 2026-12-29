import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { SystemPrompt } from "@qianji/system-prompt";
import { Tools } from "@qianji/tools";
import { Ui } from "@qianji/ui";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as memory from "../src/index.ts";

describe("a month of preferences", () => {
  let dir: string;
  let file: string;
  const history = Array.from({ length: 30 }, (_, i) => [
    "## 第 " + (i + 1) + " 天", "先写结论", "写清责任人", "附交付日期", "",
  ].join("\n")).join("\n");
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "qj-month-"));
    file = join(dir, "memory.md");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it.each(["user", "project"] as const)("disables the %s tool without disabling the other layer", async scope => {
    const ctx = new Context();
    try {
      await ctx.plugin(Tools);
      await ctx.plugin(SystemPrompt);
      await ctx.plugin(memory, { file, userEnabled: scope !== "user", projectEnabled: scope !== "project" });
      const call = (args: Record<string, unknown>) => ctx.tools.execute({ id: "1", name: "desktop_memory", args },
        { sessionId: "s", cwd: dir, signal: new AbortController().signal });
      for (const action of ["read", "append", "clear"]) {
        const result = await call({ scope, action, content: "Rejected" });
        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toContain("disabled");
      }
      const other = scope === "user" ? "project" : "user";
      expect((await call({ scope: other, action: "append", content: "Weekly summary" })).isError).not.toBe(true);
      expect((await call({ scope: other, action: "append", content: "密码：仅为示例" })).isError).toBe(true);
      const text = JSON.stringify((await call({ scope: other, action: "read" })).content);
      expect(text).toContain("Weekly summary");
      expect(text).not.toContain("仅为示例");
    } finally {
      await ctx.fiber.dispose();
    }
  });

  it("shows what changed near the end of a large document in the approval", () => {
    const before = history + "## 交付方式\n每天通知\n";
    const after = before.replace("每天通知", "只在周五通知");
    const preview = memory.buildMemoryDiff(before, after);
    expect(preview).toContain("-每天通知");
    expect(preview).toContain("+只在周五通知");
    expect(preview).not.toContain("-## 第 1 天");
    expect(memory.buildMemoryDiff(history, before)).toContain("+## 交付方式");
    expect(memory.buildMemoryDiff(before, history)).toContain("-## 交付方式");
  });

  it("retains a newer edit made while approval was open", async () => {
    const ctx = new Context();
    try {
      await ctx.plugin(Ui);
      await ctx.plugin(Tools);
      await ctx.plugin(SystemPrompt);
      await ctx.plugin(memory, { file });
      writeFileSync(file, history);
      const newer = history + "只在月底汇总\n";
      ctx.ui.attach({
        request: ({ requestId }) => {
          writeFileSync(file, newer);
          queueMicrotask(() => ctx.ui.respond(requestId, true));
        },
        cancel: () => {},
        notify: () => {},
      });
      const result = await ctx.tools.execute({
        id: "weekly", name: "desktop_memory", args: { action: "append", content: "周五汇总" },
      }, { sessionId: "s", cwd: dir, signal: new AbortController().signal });
      expect(readFileSync(file, "utf8")).toBe(newer);
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain("重新读取");
    } finally {
      await ctx.fiber.dispose();
    }
  });

  it("builds the system prompt from the same personal file as the active assistant's tools", async () => {
    const ctx = new Context();
    try {
      const assistant = join(dir, "assistant.md");
      writeFileSync(file, "默认助理独有的交付清单");
      writeFileSync(assistant, "编辑助理独有的写作习惯");
      await ctx.plugin(Tools);
      await ctx.plugin(SystemPrompt);
      await ctx.plugin(memory, { file, fileFor: (id) => id === "editor" ? assistant : undefined });
      const build = (sessionId: string) => ctx.systemPrompt.build({
        sessionId, cwd: dir, model: { provider: "p", model: "m" }, tools: [],
      });
      expect(await build("editor")).toContain("编辑助理独有的写作习惯");
      expect(await build("editor")).not.toContain("默认助理独有的交付清单");
      expect(await build("main")).toContain("默认助理独有的交付清单");
    } finally {
      await ctx.fiber.dispose();
    }
  });
});
