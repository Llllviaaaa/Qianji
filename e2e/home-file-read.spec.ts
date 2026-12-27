import { readFileSync } from "node:fs";
import { join } from "node:path";
import { answer, composer, expect, settled, test, textReply, toolReply } from "./fixtures.ts";

test("summarize-file starter gives the Host a readable attachment and leaves the file untouched", async ({ app, harness }) => {
  const path = join(harness.workspace, "notes.txt");
  const original = readFileSync(path, "utf8");
  await app.evaluate(file => {
    Object.assign(window, { __E2E_OPEN_PATH__: file });
  }, path);
  await app.getByRole("button", { name: "选文件做总结" }).click();
  await expect(composer(app)).toHaveValue(/概括附件/);
  await expect(app.getByRole("button", { name: "移除附件 notes.txt" })).toBeVisible();
  expect(harness.provider.requests).toHaveLength(0);

  // The scripted reply only controls which tool to ask for. Check the actual
  // input and its result on either side of the tool call independently.
  harness.provider.push(
    toolReply([{ id: "first-file", name: "read", args: { path } }]),
    textReply("notes.txt 里有一句问候。原文为 hello from the workspace。"),
  );
  await composer(app).press("Enter");
  await expect(answer(app, "原文为 hello from the workspace")).toBeVisible();
  await settled(app);
  const [start, afterRead] = harness.provider.requests;
  expect(harness.provider.requests).toHaveLength(2);
  const prompt = JSON.stringify(start?.messages);
  expect(prompt).toContain("概括附件");
  expect(prompt).toContain(JSON.stringify(path).slice(1, -1));
  expect(prompt).not.toContain(original.trim());
  expect(JSON.stringify(afterRead?.messages.at(-1))).toContain(original.trim());
  expect(readFileSync(path, "utf8")).toBe(original);
  await expect(composer(app)).toHaveValue("");
  await expect(app.getByRole("button", { name: "移除附件 notes.txt" })).toHaveCount(0);
});
