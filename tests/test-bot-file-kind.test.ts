import { describe, expect, it } from "vitest";
import { botFileKind } from "@qianji/protocol";
import { classifyBotFile } from "../packages/host/src/bot/bot-files-helpers.ts";
import { classifyBotDeliverablePath } from "../src/builtin-plugins/bot-mode/botDeliverableFiles";

describe("botFileKind", () => {
  it("maps extensions to card kinds", () => {
    expect(["md", "tsv", "png", "docx", "ts", "log", "exe", ""].map(botFileKind)).toEqual([
      "markdown", "csv", "image", "office", "code", "text", "binary", "binary",
    ]);
  });

  it("gives the Host and the renderer the same answer", () => {
    for (const name of ["prod.env", "build.dockerfile", "report.pdf", "clip.mkv", "data.bin"]) {
      expect(classifyBotDeliverablePath(name).kind, name).toBe(classifyBotFile(name).kind);
    }
  });
});
