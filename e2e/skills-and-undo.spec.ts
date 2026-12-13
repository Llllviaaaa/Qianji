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
  await dialog.getByRole("checkbox").last().check();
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
  await app.getByRole("button", { name: "选择撤销" }).click();
  const dialog = app.getByRole("dialog", { name: "选择要撤销的改动" });
  await expect(dialog).toContainText("仅显示本轮");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: /撤销选中/ }).click();
  await expect(dialog).toHaveCount(0);
  const patch = await app.evaluate(() => (window as unknown as {
    __E2E_TAURI_CALLS__: Array<{ command: string; args: { patch: string } }>;
  }).__E2E_TAURI_CALLS__.find(c => c.command === "git_apply_patch")?.args.patch);
  if (!patch) throw new Error("no reverse patch");
  execFileSync("git", ["apply", "--reverse", "-"], { cwd, input: patch, windowsHide: true });
  expect(readFileSync(notes, "utf8")).toBe("personal\n");
});
