import { describe, expect, it } from "vitest";
import { appendAttachedFiles, parseSlashCommandText, splitAttachedFiles, splitMessageHeaders } from "@qianji/protocol";

describe("user message envelope", () => {
  const files = [
    { fileName: "a.ts", path: "D:\\work\\a.ts" },
    { fileName: "b c.pdf", path: "/docs/b c.pdf" },
  ];

  it("reads back the files the composer wrote", () => {
    expect(splitAttachedFiles(appendAttachedFiles("看一下", files))).toEqual({ text: "看一下", files });
    expect(splitAttachedFiles(appendAttachedFiles("", files))).toEqual({ text: "", files });
    expect(appendAttachedFiles("  只有正文 ", [])).toBe("只有正文");
  });

  it("separates the quote and connector header from the body", () => {
    expect(splitMessageHeaders("> 上一条\n> 第二行\n\n[已关联连接器上下文: GitHub、Notion]\n继续")).toEqual({
      quotedText: "上一条\n第二行",
      connectors: ["GitHub", "Notion"],
      text: "继续",
    });
    expect(splitMessageHeaders("普通消息")).toEqual({ quotedText: null, connectors: [], text: "普通消息" });
  });

  it("recognizes slash commands and skills", () => {
    expect(parseSlashCommandText("/skill:design 检查")).toEqual({ command: "skill:design", args: "检查", skillName: "design" });
    expect(parseSlashCommandText(" /goal 发布 ")).toEqual({ command: "goal", args: "发布", skillName: undefined });
    expect(parseSlashCommandText("不是命令 /goal")).toBeNull();
    expect(parseSlashCommandText("/usr/bin/env")).toBeNull();
  });
});
