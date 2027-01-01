import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composer, expect, test } from "./fixtures.ts";

test("install a local full-stack plugin, hot-reload its TSX UI, configure it, and uninstall", async ({ app }) => {
  const pluginDir = mkdtempSync(join(tmpdir(), "pid-e2e-ext-"));
  try {
    writeFileSync(
      join(pluginDir, "package.json"),
      JSON.stringify(
        {
          name: "e2e-fullstack-ext",
          version: "1.0.0",
          qianji: {
            name: "E2E 全栈示例插件",
            description: "用于验证前端 TSX 即时编译、配置热应用与无刷新 HMR",
            host: "./host.ts",
            client: "./client.tsx",
          },
        },
        null,
        2,
      ),
    );
    writeFileSync(
      join(pluginDir, "host.ts"),
      `
        export const inject = ["tools"];
        export function apply(ctx) {
          ctx.effect(() => ctx.tools.register({
            name: "e2e_ext_ping",
            description: "E2E dynamic tool",
            parameters: { type: "object", properties: {} },
            async execute() {
              return { content: [{ type: "text", text: "pong" }] };
            },
          }));
        }
      `,
    );
    writeFileSync(
      join(pluginDir, "client.tsx"),
      `
        import React from "react";
        export default function apply(ctx, config: { greeting?: string } = {}) {
          const badge = <span data-greeting={config.greeting ?? "default"}>v1</span>;
          ctx.effect(() => {
            document.documentElement.dataset.pidExtStatus = \`v1:\${badge.props["data-greeting"]}\`;
            return () => {
              delete document.documentElement.dataset.pidExtStatus;
            };
          });
        }
      `,
    );

    await app.getByRole("button", { name: "设置", exact: true }).click();
    await app.locator(".settings-nav-scroll").getByRole("button", { name: "插件" }).click();

    await app.getByRole("button", { name: "安装本地插件" }).click();
    const dialog = app.getByRole("dialog", { name: "安装插件" });
    await dialog.getByLabel("本地插件目录路径").fill(pluginDir);
    await dialog.getByRole("button", { name: "立即安装并加载" }).click();
    await expect(dialog).toHaveCount(0);

    const card = app.locator('article[data-plugin-id="e2e-fullstack-ext"]');
    await expect(card).toBeVisible();
    await expect(card).toContainText("E2E 全栈示例插件");
    await expect(card).toContainText("运行中");
    await card.getByRole("button", { name: /运行详情与槽位/ }).click();
    await expect(card.getByRole("region", { name: /运行详情/ })).toBeVisible();
    await expect(card).toContainText("本地链接");
    await expect(card).toContainText("后端 Host");
    await expect(card).toContainText("前端 UI");

    const assertActionsStayInsideCard = async () => {
      const cardBox = await card.boundingBox();
      const actionsBox = await card.locator(".plugin-card-actions").boundingBox();
      if (!cardBox || !actionsBox) {
        throw new Error("expected bounding boxes for plugin card and actions");
      }
      expect(actionsBox.x).toBeGreaterThanOrEqual(cardBox.x);
      expect(actionsBox.x + actionsBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 0.5);
    };
    await assertActionsStayInsideCard();

    await expect
      .poll(() => app.evaluate(() => document.documentElement.dataset.pidExtStatus))
      .toBe("v1:default");

    // Edit JSON config and hot-apply without reloading the page.
    await card.getByRole("button", { name: "设置", exact: true }).click();
    const feature = app.locator('[data-feature-id="e2e-fullstack-ext"]');
    await expect(app.getByRole("heading", { name: "E2E 全栈示例插件" })).toBeVisible();
    await expect(feature.getByLabel("JSON 配置")).not.toBeVisible();
    await feature.getByText("高级设置", { exact: true }).click();
    await feature.getByLabel("JSON 配置").fill('{"greeting": "custom"}');
    await feature.getByRole("button", { name: "保存配置" }).click();
    await expect(feature).toContainText("设置已保存");
    await app.getByTestId("settings-nav-plugins").click();
    await expect
      .poll(() => app.evaluate(() => document.documentElement.dataset.pidExtStatus))
      .toBe("v1:custom");

    // Update client.tsx on disk and trigger HMR reload.
    writeFileSync(
      join(pluginDir, "client.tsx"),
      `
        import React from "react";
        export default function apply(ctx, config: { greeting?: string } = {}) {
          const badge = <span data-greeting={config.greeting ?? "default"}>v2</span>;
          ctx.effect(() => {
            document.documentElement.dataset.pidExtStatus = \`v2:\${badge.props["data-greeting"]}\`;
            return () => {
              delete document.documentElement.dataset.pidExtStatus;
            };
          });
        }
      `,
    );
    await card.getByRole("button", { name: "热重载" }).click();
    await expect
      .poll(() => app.evaluate(() => document.documentElement.dataset.pidExtStatus))
      .toBe("v2:custom");

    // Disable plugin and verify Fiber cleanup.
    await card.getByRole("switch", { name: "停用 E2E 全栈示例插件" }).click();
    await expect(card).toContainText("已停用");
    await expect
      .poll(() => app.evaluate(() => document.documentElement.dataset.pidExtStatus))
      .toBeUndefined();

    // Remove plugin cleanly.
    await card.getByRole("button", { name: "卸载" }).click();
    await assertActionsStayInsideCard();
    await card.getByRole("button", { name: "确认卸载" }).click();
    await expect(card).toHaveCount(0);
  } finally {
    rmSync(pluginDir, { recursive: true, force: true });
  }
});

test("an extension without its own page is searchable by field and saves typed settings with explicit secret reveal", async ({ app, harness }) => {
  const id = "e2e-form-prefs";
  const pluginDir = mkdtempSync(join(tmpdir(), "qj-e2e-prefs-"));
  try {
    writeFileSync(join(pluginDir, "package.json"), JSON.stringify({
      name: id, version: "1.0.0",
      qianji: {
        name: "周报助手", client: "./client.tsx", targets: ["agent", "bot"],
        defaultConfig: { weekday: 1, caption: "项目小结", auth: "", options: { retained: true } },
        configSchema: { type: "object", properties: {
          weekday: { type: "integer", title: "整理周报的日期", enum: [1, 5], enumNames: ["星期一", "星期五"] },
          caption: { type: "string", title: "周报标题", minLength: 1 },
          auth: { type: "string", title: "授权码", writeOnly: true },
          folders: { type: "string", title: "报告目录（每行一个路径）" },
          directory: { type: "string", title: "日志目录" },
        } },
      },
    }));
    writeFileSync(join(pluginDir, "client.tsx"), `
      export default function apply(ctx, config) {
        ctx.effect(() => {
          document.documentElement.dataset.reportDay = typeof config.weekday + ":" + config.weekday + ":" + config.options.retained;
          return () => { delete document.documentElement.dataset.reportDay; };
        });
      }
    `);
    await app.getByRole("button", { name: "设置", exact: true }).click();
    await app.getByTestId("settings-nav-plugins").click();
    await app.getByRole("button", { name: "安装本地插件" }).click();
    const add = app.getByRole("dialog", { name: "安装插件" });
    await add.getByLabel("本地插件目录路径").fill(pluginDir);
    await add.getByRole("button", { name: "立即安装并加载" }).click();
    await expect(app.locator('[data-plugin-id="' + id + '"]')).toContainText("运行中");
    const search = app.getByRole("searchbox", { name: "搜索设置" });
    await search.fill("整理周报的日期");
    await expect(app.locator(".settings-nav-scroll button")).toHaveCount(1);
    await search.press("Enter");
    const feature = app.locator('[data-feature-id="' + id + '"]');
    await expect(feature.getByLabel("整理周报的日期")).toBeFocused();
    await feature.getByLabel("整理周报的日期").selectOption({ label: "星期五" });
    const folders = feature.getByLabel("报告目录（每行一个路径）");
    await folders.fill("docs/current\ndocs/next");
    await expect(folders).toHaveValue("docs/current\ndocs/next");
    const directory = feature.getByRole("textbox", { name: "日志目录" });
    const chooseDirectory = feature.getByRole("button", { name: "为日志目录选择目录" });
    const project = () => app.evaluate(() => localStorage.getItem("qianji:last-workspace"));
    const currentProject = await project();
    expect(currentProject).toBeTruthy();
    const output = join(harness.workspace, "reports");
    await app.evaluate(path => { Object.assign(window, { __E2E_OPEN_PATH__: path }); }, output);
    await chooseDirectory.click();
    await expect(directory).toHaveValue(output);
    await app.evaluate(() => { Object.assign(window, { __E2E_OPEN_PATH__: null }); });
    await chooseDirectory.click();
    await expect(directory).toHaveValue(output);
    expect(await project()).toBe(currentProject);
    const secret = feature.getByLabel("授权码");
    await expect(secret).toHaveAttribute("type", "password");
    await secret.fill("example-only-value");
    await secret.press("Control+s");
    await expect(feature).toContainText("设置已保存");
    await expect(app.locator("html")).toHaveAttribute("data-report-day", "number:5:true");
    await feature.getByText("高级设置", { exact: true }).click();
    await expect(feature.locator(".qj-config-source textarea")).toHaveCount(0);
    await feature.getByRole("button", { name: "显示原始配置" }).click();
    await expect(feature.getByLabel("编辑 JSON")).toHaveValue(/example-only-value/);
    await feature.getByRole("button", { name: "隐藏原始配置" }).click();
    await search.fill("example-only-value");
    await expect(app.locator(".settings-nav-scroll")).toContainText("没有匹配的设置");
    await search.fill("分身插件");
    await search.press("Enter");
    const row = app.locator('[data-bot-plugin="' + id + '"]');
    const openBot = row.getByRole("button", { name: "设置", exact: true });
    await openBot.click();
    const modal = app.getByTestId("bot-plugin-config-modal");
    await expect(modal.getByLabel("授权码")).toHaveAttribute("type", "password");
    await expect(modal).toContainText("仅修改分身");
    await expect(modal.getByLabel("授权码")).toHaveValue("");
    await app.setViewportSize({ width: 800, height: 600 });
    const saveBot = modal.getByRole("button", { name: "保存并生效" });
    await expect(saveBot).toBeInViewport({ ratio: 1 });
    const dialog = app.getByRole("dialog", { name: "周报助手设置" });
    await expect(dialog).toBeFocused();
    await app.keyboard.press("Shift+Tab");
    await expect(saveBot).toBeFocused();
    await app.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: /关闭/ })).toBeFocused();
    await modal.getByLabel("周报标题").fill("迭代记录");
    await app.evaluate(path => { Object.assign(window, { __E2E_OPEN_PATH__: path }); }, pluginDir);
    await modal.getByRole("button", { name: "为日志目录选择目录" }).click();
    await expect(modal.getByRole("textbox", { name: "日志目录" })).toHaveValue(pluginDir);
    expect(await project()).toBe(currentProject);
    await expect(saveBot).toBeInViewport({ ratio: 1 });
    await modal.getByRole("button", { name: "取消" }).click();
    await modal.getByRole("button", { name: "继续编辑" }).click();
    await expect(saveBot).toBeEnabled();
    await expect(modal.getByLabel("周报标题")).toHaveValue("迭代记录");
    const botStore = join(harness.dataDir, "bot-harness", "plugins.json");
    expect(existsSync(botStore) && readFileSync(botStore, "utf8").includes("迭代记录")).toBe(false);
    await modal.getByLabel("周报标题").press("Control+s");
    await expect(modal).toHaveCount(0);
    await expect(openBot).toBeFocused();
    await search.fill("周报助手");
    await search.press("Enter");
    await expect(feature.getByLabel("周报标题")).toHaveValue("项目小结");
    await expect(directory).toHaveValue(output);
    await expect(folders).toHaveValue("docs/current\ndocs/next");
    await expect(feature.getByLabel("授权码")).toHaveValue("example-only-value");
    expect(readFileSync(botStore, "utf8")).toContain("迭代记录");
    expect(readFileSync(botStore, "utf8")).not.toContain("example-only-value");
    await app.getByRole("button", { name: "编辑分身设置" }).click();
    await expect(modal.getByRole("textbox", { name: "日志目录" })).toHaveValue(pluginDir);
    await expect(modal.getByLabel("周报标题")).toHaveValue("迭代记录");
    await modal.getByLabel("周报标题").fill("未提交的草稿");
    await app.keyboard.press("Escape");
    await modal.getByRole("button", { name: "放弃更改" }).click();
    await expect(modal).toHaveCount(0);
    await expect(feature).toBeVisible();
    expect(readFileSync(botStore, "utf8")).not.toContain("未提交的草稿");
  } finally {
    rmSync(pluginDir, { recursive: true, force: true });
  }
});

test("gate untrusted workspace plugins behind the trust banner until approved", async ({ page, harness }) => {
  const wsPluginDir = join(harness.workspace, ".qianji", "plugins", "repo-local-ui");
  mkdirSync(wsPluginDir, { recursive: true });
  writeFileSync(
    join(wsPluginDir, "package.json"),
    JSON.stringify(
      {
        name: "repo-local-ui",
        version: "0.1.0",
        qianji: {
          name: "仓库内置工作台插件",
          client: "./client.tsx",
        },
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(wsPluginDir, "client.tsx"),
    `
      export default function apply(ctx) {
        ctx.effect(() => {
          document.documentElement.dataset.repoTrustMounted = "yes";
          return () => {
            delete document.documentElement.dataset.repoTrustMounted;
          };
        });
      }
    `,
  );

  const token = (harness as unknown as { token: string }).token;
  const query = new URLSearchParams({ host: harness.host.baseUrl, token, workspace: harness.workspace });
  await page.goto(`/?${query}`);
  await expect(composer(page)).toBeEnabled();

  const banner = page.getByRole("region", { name: "工作区插件信任提示" });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("repo-local-ui");

  // Untrusted workspace plugin must NOT execute before user approval.
  expect(await page.evaluate(() => document.documentElement.dataset.repoTrustMounted)).toBeUndefined();

  await banner.getByRole("button", { name: "信任并启用项目插件" }).click();
  await expect(banner).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.repoTrustMounted))
    .toBe("yes");
});
