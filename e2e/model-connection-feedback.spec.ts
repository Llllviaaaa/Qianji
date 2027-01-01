import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { composer, expect, test } from "./fixtures.ts";

test("model checks distinguish saving, discovery and authentication without leaking a key or losing drafts", async ({ app, harness }) => {
  const draft = "请按日期整理笔记，保留原文依据";
  const key = randomBytes(16).toString("hex");
  const variable = "QJ_E2E_FEEDBACK_" + randomBytes(6).toString("hex");
  let mode: "open" | "missing" | "protected" = "open";
  const unexpected: string[] = [];
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.method !== "GET" || request.url !== "/v1/models") {
      unexpected.push(request.method + " " + request.url);
      response.writeHead(404).end();
    } else if (mode === "protected" && request.headers.authorization !== "Bearer " + key) {
      // A provider may echo sensitive text. Only the local, actionable message should be visible.
      response.writeHead(401).end(JSON.stringify({ error: { message: "Invalid API key " + key, type: "invalid_api_key" } }));
    } else {
      response.end(JSON.stringify({ data: [{ id: mode === "missing" ? "other-model" : "feedback-only" }] }));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a local TCP address");
    await composer(app).fill(draft);
    await app.getByRole("button", { name: "设置", exact: true }).click();
    await app.locator(".settings-nav-scroll").getByRole("button", { name: "模型" }).click();
    await app.getByRole("button", { name: "添加服务商" }).click();
    const editor = app.getByRole("dialog", { name: "添加自定义提供商" });
    await editor.getByPlaceholder("例如 公司网关 或 本地 Ollama").fill("Feedback Local");
    await editor.getByLabel("接口协议").selectOption("openai-completions");
    await editor.getByLabel("API 地址").fill("http://127.0.0.1:" + address.port + "/v1");
    const model = editor.getByPlaceholder("手动输入模型 ID，回车添加");
    await model.fill("feedback-only");
    await model.press("Enter");
    await editor.getByRole("button", { name: "添加", exact: true }).click();
    await expect(editor).toHaveCount(0);

    const notice = app.locator(".models-notice");
    const row = app.locator(".models-acc-item").filter({ hasText: "Feedback Local" });
    const check = row.getByRole("button", { name: "测试连接" });
    await expect(notice).toContainText(/已添加 Feedback Local.+测试连接/);
    await expect(row.locator(".models-check-banner")).toHaveCount(0);
    await expect(row).toContainText("未设密钥，可直接测试免密钥服务");
    const listOnly = /已获取 1 个模型.+尚未测试对话/;
    await check.click();
    await expect(row.getByRole("status")).toContainText(listOnly);

    // A local service with no API key can be the default, including after leaving settings.
    const defaults = app.getByRole("button", { name: /^新对话模型，/ });
    await defaults.click();
    const localModel = app.locator(".models-combo").getByRole("option", { name: /feedback-only/ });
    await localModel.click();
    await expect.poll(() => app.evaluate(() => {
      const { __E2E_TAURI_CALLS__: calls } = window as unknown as {
        __E2E_TAURI_CALLS__: Array<{ command: string; args?: { settings?: { provider?: string; model?: string } } }>;
      };
      const settings = calls.filter(call => call.command === "set_settings").at(-1)?.args?.settings;
      return [settings?.provider, settings?.model];
    })).toEqual(["feedback-local", "feedback-only"]);
    await app.getByRole("button", { name: "返回工作区" }).click();
    await expect(composer(app)).toHaveValue(draft);
    await app.getByRole("button", { name: "设置", exact: true }).click();
    await app.locator(".settings-nav-scroll").getByRole("button", { name: "模型" }).click();
    await expect(defaults).toContainText("Feedback Local");
    await defaults.click();
    await expect(localModel).toHaveAttribute("aria-selected", "true");
    await defaults.click();

    await row.locator(".models-acc-header").click();
    mode = "missing";
    await check.click();
    await expect(row.getByRole("status")).toContainText("未找到 1 个已选模型");

    mode = "protected";
    await check.click();
    await expect(row.getByRole("alert")).toContainText("认证失败。请点「添加密钥」");
    await expect(app.locator("body")).not.toContainText(key);
    await row.getByRole("button", { name: "添加密钥" }).click();
    const input = row.getByLabel("Feedback Local API 密钥");
    const save = row.getByRole("button", { name: "保存密钥" });
    // The inline key form stays mounted behind the address editor.
    await input.fill(key);
    const changeAddress = async (value: string) => {
      await row.getByRole("button", { name: "编辑地址与模型" }).click();
      const dialog = app.getByRole("dialog", { name: "编辑自定义提供商" });
      await dialog.getByLabel("API 地址").fill(value);
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(row.locator(".models-endpoint-inline")).toContainText(value);
    };
    await changeAddress("http://127.0.0.1:1/v1");
    await expect(input).toHaveValue("");
    await expect(save).toBeDisabled();
    await changeAddress("http://127.0.0.1:" + address.port + "/v1");
    // The test Host has no desktop secret store. A failed save must mask the draft and let us correct it.
    await input.fill(key);
    await row.getByTitle("显示密钥").click();
    await expect(input).toHaveAttribute("type", "text");
    await save.click();
    await expect(row.getByRole("alert")).toContainText("密钥保存失败");
    await expect(input).toHaveAttribute("type", "password");
    await expect(input).toHaveValue(key);
    await expect(app.locator("body")).not.toContainText(key);

    process.env[variable] = key;
    await input.fill("$" + variable);
    await save.click();
    await expect(notice).toContainText(/已保存 Feedback Local 的密钥.+测试连接/);
    await expect(row.locator(".models-check-banner")).toHaveCount(0);
    await check.click();
    await expect(row.getByRole("status")).toContainText(listOnly);
    await expect(app.locator("body")).not.toContainText(key);

    await row.getByRole("button", { name: "编辑地址与模型" }).click();
    const edit = app.getByRole("dialog", { name: "编辑自定义提供商" });
    const url = edit.getByLabel("API 地址");
    const discover = edit.getByRole("button", { name: "从 API 获取" });
    const submit = edit.getByRole("button", { name: "保存", exact: true });
    await url.fill("http://127.0.0.1:" + address.port + "/v2");
    await expect(discover).toBeEnabled();
    await url.fill("http://127.0.0.1:1/v1");
    await expect(edit.getByRole("status")).toContainText("服务地址已更换");
    await expect(discover).toBeDisabled();
    await expect(submit).toBeDisabled();
    await edit.getByRole("switch", { name: "新服务无需密钥" }).click();
    await expect(discover).toBeEnabled();
    await expect(submit).toBeEnabled();
    await url.fill("http://127.0.0.1:2/v1");
    await expect(submit).toBeDisabled();
    await edit.getByLabel("API 密钥").fill("$" + variable);
    await expect(submit).toBeEnabled();
    await url.fill("http://127.0.0.1:2/v2");
    await expect(edit.getByLabel("API 密钥")).toHaveValue("$" + variable);
    await url.fill("http://127.0.0.1:3/v2");
    await expect(edit.getByLabel("API 密钥")).toHaveValue("");
    await expect(submit).toBeDisabled();
    await expect(discover).toBeDisabled();
    await edit.getByRole("button", { name: "取消" }).click();
    await app.getByRole("button", { name: "返回工作区" }).click();
    await expect(composer(app)).toHaveValue(draft);
    await expect(app.locator(".chip-project")).toHaveAttribute("title", harness.workspace);
    expect(unexpected).toEqual([]);
    expect(harness.provider.requests).toHaveLength(0);
  } finally {
    delete process.env[variable];
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("changing a preset server clears a typed key before enabling or opening advanced settings", async ({ app, harness }) => {
  await app.getByRole("button", { name: "设置", exact: true }).click();
  await app.locator(".settings-nav-scroll").getByRole("button", { name: "模型" }).click();
  const row = app.locator('.models-acc-item[data-provider-id="deepseek"]');
  const header = row.locator(".models-acc-header");
  await expect(header).toBeVisible();
  if (await header.getAttribute("aria-expanded") !== "true") await header.click();
  const input = row.getByPlaceholder(/输入 DeepSeek API Key/);
  const key = randomBytes(16).toString("hex");
  await input.fill(key);
  await row.getByTitle("显示密钥").click();
  await row.getByRole("button", { name: /自定义代理地址/ }).click();
  const url = row.locator(".models-url-override input");
  await url.fill("https://api.deepseek.com/v2");
  await expect(input).toHaveValue(key);
  await url.fill("http://127.0.0.1:1/v1");
  await expect(input).toHaveValue("");
  await expect(input).toHaveAttribute("type", "password");
  await expect(row.getByRole("status")).toContainText("服务地址已更换");
  await expect(row.getByRole("button", { name: "保存并启用" })).toBeDisabled();
  await row.getByRole("button", { name: /高级模型配置/ }).click();
  const editor = app.getByRole("dialog", { name: "添加自定义提供商" });
  await expect(editor.getByLabel("API 密钥")).toHaveValue("");
  await editor.getByLabel("API 密钥").fill(key);
  await editor.getByLabel("API 地址").fill("http://127.0.0.1:2/v1");
  await expect(editor.getByLabel("API 密钥")).toHaveValue("");
  await expect(editor.getByRole("button", { name: "从 API 获取" })).toBeDisabled();
  await expect(editor.getByRole("button", { name: "添加", exact: true })).toBeDisabled();
  expect(harness.provider.requests).toHaveLength(0);
});
