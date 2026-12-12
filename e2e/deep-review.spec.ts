import { execFileSync } from "node:child_process";
import { answer, expect, openHubPlugin, send, settled, test, textReply, toolReply } from "./fixtures.ts";

test("deep review previews Git before serving the same patch to two readers and a verifier", async ({ app, harness }) => {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: harness.workspace, windowsHide: true });
  git("init", "-q");
  git("add", "notes.txt");
  const diff = toolReply([{ id: "patch", name: "code_review_diff", args: { mode: "staged" } }]);
  const issue = { file: "notes.txt", side: "new", line: 1, quote: "hello from the workspace", reason: "漏了预期的名称" };
  const result = (...items: object[]) => textReply(JSON.stringify({ items }));
  harness.provider.push(textReply("已打开项目"), diff, diff, result(issue), result(issue), diff,
    result({ id: 1, verdict: "unknown", evidence: "当前差异缺少名称要求" }));
  await send(app, "检查项目");
  await expect(answer(app, "已打开项目")).toBeVisible();
  await settled(app);
  await openHubPlugin(app, "深度审查");
  const panel = app.getByRole("region", { name: "深度审查" });
  await panel.getByRole("button", { name: "预览范围" }).click();
  await expect(panel).toContainText("已暂存 · 1 个文件");
  expect(harness.provider.requests).toHaveLength(1);
  await panel.getByRole("button", { name: "开始只读审查" }).click();
  await expect(panel).toContainText("当前差异缺少名称要求");
  await expect(panel).toContainText("1 条发现 · 0 条得到复核支持");
  await expect(panel).toContainText("待确认");
  expect(harness.provider.requests).toHaveLength(7);
});
