import { expect, openAppMenu, test } from "./fixtures.ts";

test("check from Help, preview the notes, postpone, reopen from settings and confirm a restart", async ({ app }, info) => {
  // The real desktop installer must never be invoked from browser tests.
  await app.evaluate(() => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: unknown) => Promise<unknown> };
      updateTestCalls: string[];
    };
    const original = w.__TAURI_INTERNALS__.invoke;
    w.updateTestCalls = [];
    w.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command.startsWith("desktop_update_")) w.updateTestCalls.push(command);
      if (command === "desktop_update_check") return { version: "0.5.0", notes: "新增插件市场和便笺板", cached: false };
      return original(command, args);
    };
  });
  const calls = () => app.evaluate(() => (window as unknown as { updateTestCalls: string[] }).updateTestCalls);
  await (await openAppMenu(app, "帮助")).getByText("检查更新").click();
  const dialog = app.getByRole("dialog", { name: "千机应用更新" });
  await expect(dialog).toContainText("更新已就绪");
  await expect(dialog).toContainText("新增插件市场和便笺板");
  await expect(dialog).toContainText("签名已验证");
  await app.screenshot({ path: info.outputPath("update-ready.png") });
  await dialog.getByRole("button", { name: "稍后" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await calls()).toEqual(["desktop_update_check", "desktop_update_download"]);
  await app.getByRole("button", { name: "设置", exact: true }).click();
  await app.getByText("更新方式", { exact: true }).click();
  await expect(app.getByRole("button", { name: "应用更新方式" })).toHaveText("自动下载，提醒安装");
  await app.getByRole("button", { name: "更新已就绪" }).click();
  await dialog.getByRole("button", { name: "重启并更新" }).click();
  expect(await calls()).toEqual(["desktop_update_check", "desktop_update_download", "desktop_update_install"]);
  await app.addInitScript(() => { Object.assign(window, { __E2E_APP_VERSION__: "0.5.0" }); });
  await app.reload();
  const notice = app.locator(".qj-update-notice");
  await expect(notice).toContainText("千机已更新至 v0.5.0");
  await notice.getByText("查看更新内容").click();
  await expect(notice.getByText("新增插件市场和便笺板")).toBeVisible();
  await app.screenshot({ path: info.outputPath("updated.png") });
  await app.reload();
  await expect(app.locator("textarea.composer-input")).toBeEnabled();
  await expect(notice).toHaveCount(0);
});

test("settings saves the automatic update preference and can check on demand", async ({ app }, info) => {
  await app.getByRole("button", { name: "设置", exact: true }).click();
  await app.getByText("更新方式", { exact: true }).click();
  const mode = app.getByRole("button", { name: "应用更新方式" });
  await mode.click();
  await app.getByRole("option", { name: "手动检查" }).click();
  await expect(mode).toHaveText("手动检查");
  await app.locator(".settings-back-btn").click();
  await app.getByRole("button", { name: "设置", exact: true }).click();
  await expect(app.getByRole("switch", { name: "自动检查更新" })).toHaveAttribute("aria-checked", "false");
  await app.getByText("更新方式", { exact: true }).click();
  await expect(mode).toHaveText("手动检查");
  await app.getByRole("button", { name: "检查更新" }).click();
  const dialog = app.getByRole("dialog", { name: "千机应用更新" });
  await expect(dialog).toContainText("已是最新版本");
  await app.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(mode).toBeVisible();
  await app.screenshot({ path: info.outputPath("update-mode.png") });
});
