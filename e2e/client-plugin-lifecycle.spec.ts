import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composer, expect, test } from "./fixtures.ts";

test("two renderers reload unchanged plugins, pause one window, then converge after an update", async ({ app }) => {
  const pluginDir = mkdtempSync(join(tmpdir(), "qj-client-lifecycle-"));
  const peer = await app.context().newPage();
  const writeClient = (version: number) => writeFileSync(join(pluginDir, "client.tsx"), `
    import React from "react";
    export const inject = ["slots"];
    export function apply(ctx) {
      const data = document.documentElement.dataset;
      const instance = Number(data.qjLifecycleCount ?? "0") + 1;
      data.qjLifecycleCount = String(instance);
      ctx.slots.register("shell.overlays", {
        id: "qj-lifecycle-test",
        component: () => <span data-testid="lifecycle-marker">v${version}:{instance}</span>,
      });
    }
  `);
  try {
    writeFileSync(join(pluginDir, "package.json"), JSON.stringify({
      name: "e2e-renderer-lifetime", version: "1.0.0",
      qianji: { name: "双窗口测试插件", client: "./client.tsx" },
    }));
    writeClient(1);
    await peer.goto(app.url());
    await expect(composer(peer)).toBeEnabled();
    await app.getByRole("button", { name: "设置", exact: true }).click();
    await app.locator(".settings-nav-scroll").getByRole("button", { name: "插件" }).click();
    await app.getByRole("button", { name: "安装本地插件" }).click();
    const install = app.getByRole("dialog", { name: "安装插件" });
    await install.getByLabel("本地插件目录路径").fill(pluginDir);
    await install.getByRole("button", { name: "立即安装并加载" }).click();
    await expect(install).toHaveCount(0);

    const own = app.getByTestId("lifecycle-marker");
    const remote = peer.getByTestId("lifecycle-marker");
    const card = app.locator('article[data-plugin-id="e2e-renderer-lifetime"]');
    await expect(own).toHaveText("v1:1");
    await expect(remote).toHaveText("v1:1");
    await card.getByRole("button", { name: "热重载" }).click();
    await expect(own).toHaveText(/^v1:[2-9]/);
    await expect(remote).toHaveText(/^v1:[2-9]/);

    await peer.keyboard.press("Control+Shift+Alt+R");
    await expect(peer.getByTestId("safe-mode-banner")).toBeVisible();
    await expect(remote).toHaveCount(0);
    await expect(app.getByTestId("safe-mode-banner")).toHaveCount(0);
    writeClient(2);
    await card.getByRole("button", { name: "热重载" }).click();
    await expect(own).toHaveText(/^v2:/);
    await expect(remote).toHaveCount(0);
    await peer.getByTestId("safe-mode-exit").click();
    await expect(remote).toHaveText(/^v2:/);
    await card.getByRole("switch", { name: "停用 双窗口测试插件" }).click();
    await expect(own).toHaveCount(0);
    await expect(remote).toHaveCount(0);
    await expect(composer(peer)).toBeEnabled();
  } finally {
    await peer.close();
    rmSync(pluginDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
