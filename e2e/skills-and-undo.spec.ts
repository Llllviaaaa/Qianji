import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { answer, composer, expect, send, settled, test, textReply, toolReply } from "./fixtures.ts";

test("skill command search, Esc, late response and failed save keep the right document", async ({ app, harness }) => {
  const file = (name: string) => join(harness.dataDir, "skills", name, "SKILL.md");
  const content = (name: string) => `---\nname: ${name}\ndescription: example\n---\nbody-of-${name}\n`;
  for (const name of ["qa-alpha", "qa-beta"]) {
    mkdirSync(join(harness.dataDir, "skills", name), { recursive: true });
    writeFileSync(file(name), content(name));
  }

  // Hold the first *real* host response until the second document is editable.
  let release: (() => void) | undefined;
  await app.routeWebSocket(/.*/, socket => {
    const server = socket.connectToServer();
    server.onMessage(message => {
      if (message.toString().includes("body-of-qa-alpha")) {
        release = () => socket.send(message);
      } else socket.send(message);
    });
  });
  await app.reload();
  await expect(composer(app)).toBeEnabled();
  await app.getByRole("button", { name: "设置", exact: true }).click();
  await app.locator(".settings-nav-scroll").getByRole("button", { name: /插件/ }).click();
  await app.getByText("插件管理工具", { exact: true }).click();
  await app.getByRole("button", { name: "技能管理", exact: true }).click();
  const search = app.getByLabel("搜索 Agent 技能");
  await search.fill("/skill:qa-beta");
  const first = app.locator('[data-skill-name="qa-alpha"]');
  const second = app.locator('[data-skill-name="qa-beta"]');
  await expect(first).toHaveCount(0);
  await expect(second).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await first.getByRole("button", { name: "编辑" }).click();
  await expect.poll(() => typeof release).toBe("function");
  await second.getByRole("button", { name: "编辑" }).click();
  const editor = second.locator("textarea");
  await expect(editor).toHaveValue(content("qa-beta"));
  release?.();
  await editor.fill("invalid frontmatter");
  const save = second.getByRole("button", { name: "保存 SKILL.md" });
  await save.click();
  await expect(app.locator(".plugins-notice.error")).toBeVisible();
  await expect(editor).toHaveValue("invalid frontmatter");
  await editor.press("Escape");
  await app.getByRole("button", { name: "继续编辑" }).click();
  await editor.fill(content("qa-beta") + "saved");
  await save.click();
  await expect(editor).toHaveCount(0);
  expect(readFileSync(file("qa-alpha"), "utf8")).toBe(content("qa-alpha"));
  expect(readFileSync(file("qa-beta"), "utf8")).toBe(content("qa-beta") + "saved");
});

test("small-window undo shows both changed lines and keeps keyboard focus in the dialog", async ({ app }) => {
  await app.setViewportSize({ width: 800, height: 600 });
  const diff = "diff --git a/notes.txt b/notes.txt\nindex 1111111..2222222 100644\n--- a/notes.txt\n+++ b/notes.txt\n"
    + "@@ -1,5 +1,5 @@\n 测试资料\n-联系人 小林\n+联系人 小周\n \n 01 资料收集\n 02 核对\n"
    + "@@ -12,5 +12,5 @@\n 09 送审\n 10 签字\n \n-审批状态 待复核\n+审批状态 已通过\n 试印稿\n";
  await app.addInitScript(raw => {
    Object.assign(window, { __E2E_GIT_SNAPSHOT__: {
      isRepository: true, branch: "main", diff: raw, files: [{ path: "notes.txt", status: "M", unstaged: true }],
    } });
  }, diff);
  await app.reload();
  await expect(composer(app)).toBeEnabled();
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="review"]').click();
  const open = app.getByTitle("选择要撤销的未暂存改动").first();
  const dialog = app.getByRole("dialog", { name: "选择要撤销的改动" });
  const second = dialog.locator(".qj-undo-hunk").last();
  const checkbox = second.getByRole("checkbox");
  const visibleChange = async () => {
    await expect(checkbox).toBeInViewport({ ratio: 1 });
    await expect(second.locator('[data-operation="remove"]')).toBeInViewport({ ratio: 1 });
    await expect(second.locator('[data-operation="restore"]')).toBeInViewport({ ratio: 1 });
  };
  await open.click();
  await expect(checkbox).toBeVisible();
  await expect(dialog).toBeFocused();
  await app.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "取消" })).toBeFocused();
  await app.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "关闭对话框" })).toBeFocused();
  await app.keyboard.press("Tab");
  await expect(dialog.getByRole("checkbox").first()).toBeFocused();
  await app.keyboard.press("Tab");
  await expect(checkbox).toBeFocused();
  await expect(checkbox).toHaveAccessibleDescription(/将移除 1 行，恢复 1 行/);
  await visibleChange();
  await app.keyboard.press("Control+k");
  // Opening the sidebar takes two frames and its search field focuses on the next one.
  await app.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
  });
  await expect(checkbox).toBeFocused();
  await app.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "取消" })).toBeFocused();
  await app.keyboard.press("Shift+Tab");
  await expect(checkbox).toBeFocused();
  await app.keyboard.press("Space");
  await expect(checkbox).toBeChecked();
  await expect(dialog.getByRole("checkbox").first()).not.toBeChecked();
  await app.keyboard.press("Escape");
  await expect(open).toBeFocused();

  await open.click();
  await expect(checkbox).not.toBeChecked();
  await checkbox.check();
  await visibleChange();
  await app.screenshot({ path: test.info().outputPath("undo-small.png") });
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(open).toBeFocused();
  await app.keyboard.press("Control+k");
  await expect(app.getByRole("textbox", { name: "搜索会话与项目" })).toBeFocused();
  const writes = await app.evaluate(() => (window as unknown as {
    __E2E_TAURI_CALLS__: { command: string }[];
  }).__E2E_TAURI_CALLS__.filter(c => ["git_apply_patch", "git_restore_files"].includes(c.command)));
  expect(writes).toHaveLength(0);
});

test("long unchanged text cannot push a short undo out of view", async ({ app }) => {
  await app.setViewportSize({ width: 800, height: 600 });
  const context = "这段资料应当保留".repeat(280);
  const diff = "diff --git a/notes.txt b/notes.txt\nindex 1111111..2222222 100644\n--- a/notes.txt\n+++ b/notes.txt\n"
    + "@@ -1,2 +1,2 @@\n " + context + "\n-待复核\n+已通过\n";
  await app.addInitScript(raw => {
    Object.assign(window, { __E2E_GIT_SNAPSHOT__: {
      isRepository: true, branch: "main", diff: raw, files: [{ path: "notes.txt", status: "M", unstaged: true }],
    } });
  }, diff);
  await app.reload();
  await expect(composer(app)).toBeEnabled();
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="review"]').click();
  await app.getByTitle("选择要撤销的未暂存改动").first().click();
  const dialog = app.getByRole("dialog", { name: "选择要撤销的改动" });
  const checkbox = dialog.getByRole("checkbox");
  await checkbox.check();
  await expect(checkbox).toBeInViewport({ ratio: 1 });
  await expect(dialog.locator('[data-operation="remove"]')).toBeInViewport({ ratio: 1 });
  await expect(dialog.locator('[data-operation="restore"]')).toBeInViewport({ ratio: 1 });
  await dialog.locator("summary").click();
  const kept = dialog.locator('[data-operation="context"] code');
  await expect(kept).toBeVisible();
  await expect(kept).toHaveText(context);
  await expect(checkbox).toBeChecked();
});

test("reading the middle of a long hunk leaves the selection and scroll position alone", async ({ app }) => {
  await app.setViewportSize({ width: 800, height: 600 });
  const diff = "diff --git a/notes.txt b/notes.txt\nindex 1111111..2222222 100644\n--- a/notes.txt\n+++ b/notes.txt\n"
    + "@@ -1 +1,80 @@\n-原文\n" + Array.from({ length: 80 }, (_, i) => "+资料 " + i + "\n").join("");
  await app.addInitScript(raw => {
    Object.assign(window, { __E2E_GIT_SNAPSHOT__: {
      isRepository: true, branch: "main", diff: raw, files: [{ path: "notes.txt", status: "M", unstaged: true }],
    } });
  }, diff);
  await app.reload();
  await expect(composer(app)).toBeEnabled();
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="review"]').click();
  await app.getByTitle("选择要撤销的未暂存改动").first().click();
  const dialog = app.getByRole("dialog", { name: "选择要撤销的改动" });
  const body = dialog.locator(".qj-dialog-body");
  const checkbox = dialog.getByRole("checkbox");
  await expect(checkbox).toBeVisible();
  const middle = await body.evaluate(node => {
    node.scrollTop = (node.scrollHeight - node.clientHeight) / 2;
    const box = node.getBoundingClientRect();
    return { x: box.x + 120, y: box.y + box.height / 2, top: node.scrollTop };
  });
  expect(middle.top).toBeGreaterThan(0);
  await expect(checkbox).not.toBeInViewport();
  await app.mouse.click(middle.x, middle.y);
  await expect(checkbox).not.toBeChecked();
  await expect(dialog.getByRole("button", { name: /撤销选中/ })).toBeDisabled();
  expect(await body.evaluate(node => node.scrollTop)).toBe(middle.top);
  await app.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("undo requires explicit selection and stops if the file changed during preview", async ({ app }) => {
  const diff = "diff --git a/notes.txt b/notes.txt\nindex 1111111..2222222 100644\n--- a/notes.txt\n+++ b/notes.txt\n"
    + "@@ -1 +1 @@\n-a\n+personal\n@@ -20 +20 @@\n-b\n+tool\n";
  await app.addInitScript(raw => {
    Object.assign(window, { __E2E_GIT_SNAPSHOT__: {
      isRepository: true, branch: "main", diff: raw, files: [{ path: "notes.txt", status: "M", unstaged: true }],
    } });
  }, diff);
  await app.reload();
  await expect(composer(app)).toBeEnabled();
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="review"]').click();
  await app.getByTitle("选择要撤销的未暂存改动").first().click();
  const dialog = app.getByRole("dialog", { name: "选择要撤销的改动" });
  const confirm = dialog.getByRole("button", { name: /撤销选中/ });
  await expect(confirm).toBeDisabled();
  await expect(dialog).toContainText("尚未选择改动");
  const second = dialog.locator(".qj-undo-hunk").last();
  await expect(second).toContainText("未选，保留现状");
  await expect(second.locator('[data-operation="remove"] code')).toHaveText("tool");
  await expect(second.locator('[data-operation="restore"] code')).toHaveText("b");
  await dialog.getByRole("checkbox").last().check();
  await expect(second).toContainText("已选，撤销此处");
  await expect(dialog.locator(".qj-undo-hunk").first()).toContainText("未选，保留现状");
  await expect(dialog).toContainText("涉及 1 个文件，将移除 1 行，恢复 1 行");
  await app.evaluate(raw => {
    (window as unknown as { __E2E_GIT_SNAPSHOT__: { diff: string } }).__E2E_GIT_SNAPSHOT__.diff = raw;
  }, diff.replace("+tool", "+newer"));
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("已停止撤销");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("checkbox").last().check();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  const commands = await app.evaluate(() => (window as unknown as {
    __E2E_TAURI_CALLS__: Array<{ command: string; args: { patch?: string } }>;
  }).__E2E_TAURI_CALLS__.filter(c => ["git_apply_patch", "git_restore_files"].includes(c.command)));
  expect(commands).toHaveLength(1);
  expect(commands[0].args).toMatchObject({ cached: false, reverse: true });
  expect(commands[0].args.patch).toContain("+newer");
  expect(commands[0].args.patch).not.toContain("personal");
});

test("undo discards stale selections and never auto-retries a write with an unknown result", async ({ app }) => {
  const git = {
    isRepository: true, branch: "main", files: [{ path: "notes.txt", status: "M", unstaged: true }],
    diff: "diff --git a/notes.txt b/notes.txt\nindex 1111111..2222222 100644\n--- a/notes.txt\n+++ b/notes.txt\n"
      + "@@ -1 +1 @@\n-原来内容\n+新内容\n",
  };
  await app.addInitScript(snapshot => { Object.assign(window, { __E2E_GIT_SNAPSHOT__: snapshot }); }, git);
  await app.reload();
  await expect(composer(app)).toBeEnabled();
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="review"]').click();
  const open = app.getByTitle("选择要撤销的未暂存改动").first();
  await expect(open).toBeVisible();
  await app.evaluate(() => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: { filter?: string }) => Promise<unknown> };
      __E2E_GIT_SNAPSHOT__: { diff: string };
      failOnRead: number;
      writes: number;
    };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.writes = 0;
    w.failOnRead = 1;
    w.__TAURI_INTERNALS__.invoke = async (command, args) => {
      // The review pane can refresh independently. Inject failures only into a visible undo transaction.
      if (command === "git_review_snapshot" && args?.filter === "unstaged" && w.failOnRead > 0
        && document.querySelector('[role="dialog"]')) {
        w.failOnRead--;
        if (w.failOnRead === 0) throw new Error("模拟读取失败");
      }
      if (command === "git_apply_patch") {
        w.writes++;
        w.__E2E_GIT_SNAPSHOT__.diff = "";
        throw new Error("模拟回执丢失");
      }
      return invoke(command, args);
    };
  });
  await open.click();
  const dialog = app.getByRole("dialog", { name: "选择要撤销的改动" });
  const confirm = dialog.getByRole("button", { name: /撤销选中/ });
  const retry = dialog.getByRole("button", { name: "重新读取改动" });
  const selected = dialog.getByRole("checkbox");
  await expect(dialog.getByRole("alert")).toContainText("模拟读取失败");
  await expect(confirm).toBeDisabled();
  await retry.click();
  await selected.check();
  await app.evaluate(() => { Object.assign(window, { failOnRead: 1 }); });
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("已停止撤销");
  await expect(selected).toHaveCount(0);
  await expect(confirm).toBeDisabled();
  await retry.click();
  await expect(selected).not.toBeChecked();
  await selected.check();
  // A changed patch passes the read but triggers a refresh. A failed refresh must also hide cached data.
  await app.evaluate(() => {
    const w = window as unknown as { __E2E_GIT_SNAPSHOT__: { diff: string }; failOnRead: number };
    w.__E2E_GIT_SNAPSHOT__.diff = w.__E2E_GIT_SNAPSHOT__.diff.replace("新内容", "第三版");
    w.failOnRead = 2;
  });
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("模拟读取失败");
  await expect(selected).toHaveCount(0);
  await expect(confirm).toBeDisabled();
  await retry.click();
  await expect(dialog).toContainText("第三版");
  await expect(selected).not.toBeChecked();
  await expect(confirm).toBeDisabled();
  await selected.check();
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("撤销结果未确认");
  await expect(selected).toHaveCount(0);
  await expect(confirm).toBeDisabled();
  await retry.click();
  await expect(dialog).toContainText("已跳过");
  await expect(selected).toHaveCount(0);
  expect(await app.evaluate(() => (window as unknown as { writes: number }).writes)).toBe(1);
});

test("conversation undo excludes an adjacent change already present before this turn", async ({ app, harness }) => {
  const cwd = harness.workspace;
  const git = (...args: string[]) => execFileSync("git", ["-c", "core.autocrlf=false", ...args],
    { cwd, encoding: "utf8", windowsHide: true });
  git("init", "-q");
  git("config", "core.autocrlf", "false");
  const root = git("rev-parse", "--show-toplevel").trim();
  git("add", "--", "notes.txt");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "init");
  const notes = join(cwd, "notes.txt");
  writeFileSync(notes, "personal\n");
  let failRead = false;
  await app.routeWebSocket(/\/rpc(?:\?|$)/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => {
      if (failRead && typeof message === "string") {
        const request = JSON.parse(message);
        if (request.method === "checkpoint.diff" && request.params?.previewPaths) {
          return socket.send(JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32603, message: "offline" } }));
        }
      }
      server.send(message);
    });
  });
  await app.addInitScript(({ repo, opened }) => {
    Object.assign(window, {
      __E2E_GIT_REPO_ROOT__: repo,
      __E2E_GIT_OPENED_ROOT__: opened,
      __E2E_GIT_SNAPSHOT__: { isRepository: true, branch: "main",
        files: [{ path: "notes.txt", status: "M", unstaged: true }], diff: "" },
    });
  }, { repo: root, opened: cwd });
  await app.reload();
  await expect(composer(app)).toBeEnabled();
  harness.provider.push(
    toolReply([{ id: "undo-read", name: "read", args: { path: "notes.txt" } }]),
    toolReply([{ id: "undo-write", name: "write", args: { path: "notes.txt", content: "personal\nassistant\n" } }]),
    textReply("Recorded."),
  );
  await send(app, "append a line");
  await app.getByRole("button", { name: "允许一次" }).click();
  await expect(answer(app, "Recorded.")).toBeVisible();
  await settled(app);
  expect(readFileSync(notes, "utf8")).toBe("personal\nassistant\n");
  await expect(app.getByRole("button", { name: "选择撤销" })).toBeVisible();
  failRead = true;
  await app.getByRole("button", { name: "选择撤销" }).click();
  const dialog = app.getByRole("dialog", { name: "选择要撤销的改动" });
  const retry = dialog.getByRole("button", { name: "重新读取改动" });
  await expect(dialog.getByRole("alert")).toContainText("无法单独确认本轮改动");
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  failRead = false;
  await retry.click();
  await expect(dialog).toContainText("仅显示本轮");
  await expect(dialog.locator('[data-operation="context"] code')).toHaveText("personal");
  await expect(dialog.locator('[data-operation="remove"] code')).toHaveText("assistant");
  await dialog.getByRole("checkbox").check();
  failRead = true;
  await dialog.getByRole("button", { name: /撤销选中/ }).click();
  await expect(dialog.getByRole("alert")).toContainText("已停止撤销");
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /撤销选中/ })).toBeDisabled();
  failRead = false;
  await retry.click();
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  await dialog.getByRole("checkbox").check();
  await expect(dialog).toContainText("涉及 1 个文件，将移除 1 行，恢复 0 行");
  await dialog.getByRole("button", { name: /撤销选中/ }).click();
  await expect(dialog).toHaveCount(0);
  const patch = await app.evaluate(() => (window as unknown as {
    __E2E_TAURI_CALLS__: Array<{ command: string; args: { patch: string } }>;
  }).__E2E_TAURI_CALLS__.find(c => c.command === "git_apply_patch")?.args.patch);
  if (!patch) throw new Error("no reverse patch");
  execFileSync("git", ["apply", "--reverse", "-"], { cwd, input: patch, windowsHide: true });
  expect(readFileSync(notes, "utf8")).toBe("personal\n");
});
