import { expect, it } from "vitest";
import { appendAttachedFiles } from "@qianji/protocol";
import { appendPrompt, reusablePrompt } from "../src/builtin-plugins/core-conversation/ReusePrompt";

it("keeps the instructions without replaying attached paths, quotes, images or connectors", () => {
  const prompt = "/skill:week 为今天的读书会写两句开场白。\n语气自然。";
  const raw = appendAttachedFiles("> 上周的内部讨论\n\n[已关联连接器上下文: 云盘、文档]\n" + prompt, [
    { path: "D:/example/prices.txt", fileName: "prices.txt" },
  ]);
  expect(reusablePrompt(raw, false)).toEqual({ text: prompt, omittedFiles: true, omittedContext: true });
  expect(reusablePrompt("", true)).toEqual({ text: "", omittedFiles: true, omittedContext: false });
  expect(reusablePrompt(appendAttachedFiles("", [{ path: "/sample", fileName: "sample" }]), false).text).toBe("");
});

it("keeps all draft characters and makes consecutive reuses idempotent", () => {
  const prompt = "核对报名时间";
  const previous = "我已有的附注 \n";
  expect(appendPrompt("", prompt)).toBe(prompt);
  expect(appendPrompt(prompt, prompt)).toBe(prompt);
  const combined = appendPrompt(previous, prompt);
  expect(combined).toBe(previous + "\n\n" + prompt);
  expect(appendPrompt(combined, prompt)).toBe(combined);
  expect(appendPrompt(previous, "")).toBe(previous);
});
