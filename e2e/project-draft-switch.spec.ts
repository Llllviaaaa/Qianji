import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { composer, expect, test } from "./fixtures.ts";

async function choosePath(app: Page, path: string) {
  await app.evaluate(value => {
    (window as Window & { __E2E_OPEN_PATH__?: string }).__E2E_OPEN_PATH__ = value;
  }, path);
}

async function browseTo(app: Page, path: string) {
  await choosePath(app, path);
  const project = app.locator(".chip-project");
  await project.click();
  await app.getByRole("button", { name: "打开其他文件夹…" }).click();
  await expect(project).toHaveAttribute("title", path);
}

test("same-named projects keep their folder hints when filtering and switching by keyboard", async ({ app, harness }) => {
  const east = join(harness.workspace, "华东", "交付工程");
  const south = join(harness.workspace, "华南", "交付工程");
  for (const cwd of [east, south]) {
    mkdirSync(cwd, { recursive: true });
    const chat = harness.host.host.ctx.sessions.create({ cwd, model: { provider: "scripted", model: "m" } });
    chat.append("user", { content: [{ type: "text", text: "核对交付记录" }] });
    await chat.flush();
  }
  await app.setViewportSize({ width: 800, height: 600 });
  await app.reload();
  const project = app.locator(".chip-project");
  await project.click();
  const list = app.getByRole("listbox", { name: "项目列表" });
  const search = app.getByRole("combobox", { name: "搜索项目" });
  await expect(list.getByTitle(east, { exact: true })).toContainText("华东/交付工程");
  await expect(list.getByTitle(south, { exact: true })).toContainText("华南/交付工程");
  await search.fill("华东/交付工程");
  await expect(list.getByRole("option")).toHaveCount(1);
  await expect(list.getByRole("option")).toContainText("华东/交付工程");
  await search.press("Enter");
  await expect(project).toHaveAttribute("title", east);
  await expect(project).toHaveText("华东/交付工程");
  await project.click();
  await list.getByTitle(south, { exact: true }).click();
  await expect(project).toHaveAttribute("title", south);
  await expect(project).toHaveText("华南/交付工程");
  expect(harness.provider.requests).toHaveLength(0);
});

test("switching projects keeps each unsent draft and its attachments, even during a paste", async ({ app, harness }) => {
  const first = harness.workspace;
  const second = join(first, "第二个项目");
  mkdirSync(second);
  const input = composer(app);
  const project = app.locator(".chip-project");
  const notes = app.getByRole("button", { name: "移除附件 notes.txt" });
  const image = app.getByRole("button", { name: "移除附件 demo.png" });
  const pending = app.getByText("正在读取附件…");

  await expect(project).toHaveAttribute("title", first);
  await choosePath(app, join(first, "notes.txt"));
  await app.getByRole("button", { name: "选文件做总结" }).click();
  await expect(notes).toBeVisible();
  await expect(input).toHaveValue(/概括附件/);
  await input.fill("第一份草稿，核对记录");

  await browseTo(app, second);
  await expect(input).toHaveValue("");
  await expect(notes).toHaveCount(0);
  await input.fill("第二份草稿，检查图片");

  // Finish the paste only after switching back, without depending on I/O speed.
  const release = await input.evaluateHandle(element => {
    const original = FileReader.prototype.readAsDataURL;
    let resume = async () => {};
    FileReader.prototype.readAsDataURL = function(blob) {
      resume = () => new Promise<void>(resolve => {
        this.addEventListener("loadend", () => resolve(), { once: true });
        original.call(this, blob);
      });
    };
    try {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File(["fixture"], "demo.png", { type: "image/png" }));
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    } finally {
      FileReader.prototype.readAsDataURL = original;
    }
    return resume;
  });
  try {
    await expect(pending).toBeVisible();
    await project.click();
    await app.getByRole("listbox", { name: "项目列表" }).getByTitle(first, { exact: true }).click();
    await expect(project).toHaveAttribute("title", first);
    await expect(input).toHaveValue("第一份草稿，核对记录");
    await expect(notes).toBeVisible();
    await expect(pending).toHaveCount(0);
  } finally {
    await release.evaluate(resume => resume());
  }
  await expect(image).toHaveCount(0);
  await expect(notes).toBeVisible();
  await expect(input).toHaveValue("第一份草稿，核对记录");

  await browseTo(app, second);
  await expect(input).toHaveValue("第二份草稿，检查图片");
  await expect(notes).toHaveCount(0);
  await expect(image).toBeVisible();
  await expect(pending).toHaveCount(0);
  // Reload reopens the fixture's original project. Only text is restorable.
  await app.reload();
  await expect(project).toHaveAttribute("title", first);
  await expect(input).toHaveValue("第一份草稿，核对记录");
  await expect(notes).toHaveCount(0);
  await browseTo(app, second);
  await expect(input).toHaveValue("第二份草稿，检查图片");
  await expect(image).toHaveCount(0);
  expect(harness.provider.requests).toHaveLength(0);
});
