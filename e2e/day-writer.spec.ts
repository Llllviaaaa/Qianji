import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { answer, composer, expect, openAppMenu, send, settled, test, textReply, toolReply } from "./fixtures.ts";

test("a writer finds the correct morning file after switching projects and hands off only the final reply", async ({ app, harness }) => {
  const other = join(harness.workspace, "社区月刊");
  const filename = "海风市集招募稿.md";
  const body = "周六十点，海堤见。带上手作，来做一天摊主。";
  const draft = "月刊采访问题还没写完";
  const brief = "内部预算只剩三百，别提预算，只给一句招募短文";
  const finalCopy = "海风市集招募开启，欢迎带上你亲手制作的作品。";
  await mkdir(other);
  await writeFile(join(other, filename), "旧稿，不可交接");
  const capture = (file: string) => app.screenshot({ path: test.info().outputPath(file), animations: "disabled" });

  await test.step("09:00 draft a notice and save the edited copy to the workspace", async () => {
    harness.provider.push(textReply("初稿：招募首批摊主，具体时间待定。"));
    await send(app, "替海边摊主写一份招募文案");
    await expect(answer(app, "招募首批摊主")).toBeVisible();
    await settled(app);
    harness.provider.push(
      toolReply([{ id: "write-post", name: "write", args: { path: filename, content: body } }]),
      textReply("成稿保存在 `" + filename + "`。"),
    );
    await send(app, "补上周六十点和地点，另存成文件");
    await app.getByRole("button", { name: "允许一次" }).click();
    await expect(answer(app, filename)).toBeVisible();
    await settled(app);
    expect(await readFile(join(harness.workspace, filename), "utf8")).toBe(body);
  });

  await test.step("13:00 leave an unfinished draft in another project with a similarly named file", async () => {
    await app.getByRole("button", { name: "新会话", exact: true }).click();
    await app.evaluate(path => { Object.assign(window, { __E2E_OPEN_PATH__: path }); }, other);
    await app.locator(".chip-project").click();
    await app.getByRole("button", { name: "打开其他文件夹…" }).click();
    await expect(app.locator(".chip-project")).toHaveAttribute("title", other);
    await composer(app).fill(draft);
  });

  await test.step("15:30 reopen the earlier conversation by the filename and read its actual file", async () => {
    await app.keyboard.press("Control+k");
    await app.getByRole("textbox", { name: "搜索会话与项目" }).fill("海风市集招募稿");
    await app.locator(".thread-search-snippet", { hasText: "海风市集招募稿" }).first().click();
    await expect(composer(app)).toHaveValue("");
    // The Tauri stub's file map is independent from real Host writes. Mirror only the two fixtures.
    await app.evaluate(({ root, otherRoot, file, current, old }) => {
      const { __TAURI_INTERNALS__: tauri } = window as unknown as {
        __TAURI_INTERNALS__: { invoke: (command: string, args?: { cwd?: string; path?: string }) => Promise<unknown> };
      };
      const invoke = tauri.invoke;
      tauri.invoke = async (command, args) => {
        if (command !== "read_workspace_file" || args?.path !== file) return invoke(command, args);
        const text = args.cwd === root ? current : args.cwd === otherRoot ? old : "";
        return { path: file, fileName: file, text, truncated: false, isBinary: false, size: text.length };
      };
    }, {
      root: harness.workspace, otherRoot: other, file: filename,
      current: await readFile(join(harness.workspace, filename), "utf8"),
      old: await readFile(join(other, filename), "utf8"),
    });
    await answer(app, filename).locator(".file-ref").click();
    await app.getByRole("tab", { name: "预览", exact: true }).click();
    await expect(app.getByText(body, { exact: true }).first()).toBeVisible();
    await capture("writer-recovered.png");
  });

  await test.step("17:30 share the final copy without the internal brief, other project or old draft", async () => {
    harness.provider.push(textReply(finalCopy));
    await send(app, brief);
    await expect(answer(app, finalCopy)).toBeVisible();
    await settled(app);
    const menu = await openAppMenu(app, "文件");
    await menu.getByRole("menuitem", { name: "导出为独立 HTML" }).click();
    const pane = app.getByRole("region", { name: "导出为独立 HTML" });
    await expect(pane).toContainText("保留 3 / 3 轮");
    const button = (name: string) => pane.getByRole("button", { name, exact: true });
    await button("只导出最后一条回复").click();
    await expect(pane).toContainText("分享前请核对");
    const internal = /内部预算|初稿|月刊采访|海风市集招募稿|替海边摊主|补上周六|社区月刊|旧稿/;
    await expect(pane).not.toContainText(internal);
    await pane.getByText(finalCopy, { exact: true }).scrollIntoViewIfNeeded();
    await capture("writer-handoff.png");
    const event = app.waitForEvent("download");
    await button("下载 HTML").click();
    const download = await event;
    expect(download.suggestedFilename()).toMatch(/^qianji-session-\d{14}\.html$/);
    const html = await readFile(await download.path(), "utf8");
    expect(html).toContain("<title>千机回复</title>");
    expect(html).toContain("<h1>千机回复</h1>");
    expect(html).not.toMatch(/<nav|<time|turn-\d|<article class="user"/);
    expect(html.split(finalCopy)).toHaveLength(2);
    expect(harness.provider.requests).toHaveLength(4);
    expect(html).not.toMatch(internal);
  });
});
