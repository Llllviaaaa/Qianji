import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, composer, expect } from "./fixtures.ts";

test("an empty home offers model settings and preserves the draft when a keyless model is added", async ({ page, harness }) => {
  let failConfigRead = false;
  let failSave = true;
  let saves = 0;
  let promptAttempts = 0;
  // Only a successful save followed by a usable catalog may offer a return to chat.
  await page.routeWebSocket(/\/rpc(?:\?|$)/, socket => {
    const server = socket.connectToServer();
    const lookups = new Set<number | string>();
    socket.onMessage(message => {
      if (typeof message === "string") {
        const request = JSON.parse(message);
        if (request.method === "session.prompt") {
          promptAttempts++;
          return socket.send(JSON.stringify({ jsonrpc: "2.0", id: request.id,
            error: { code: -32602, message: "Session session-for-test has no model; set one first" } }));
        }
        if (request.method === "provider.save") {
          saves++;
          if (failSave) {
            return socket.send(JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32603, message: "模拟保存失败" } }));
          }
        }
        if (failConfigRead && request.method === "provider.configs") {
          return socket.send(JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32603, message: "模拟刷新失败" } }));
        }
        if (request.method === "provider.list") lookups.add(request.id);
      }
      server.send(message);
    });
    server.onMessage(message => {
      if (typeof message === "string" && lookups.size > 0) {
        const response = JSON.parse(message);
        if (lookups.delete(response.id) && Array.isArray(response.result?.providers)) {
          response.result.providers = response.result.providers.filter((item: { id: string }) => item.id !== "scripted");
          return socket.send(JSON.stringify(response));
        }
      }
      socket.send(message);
    });
  });
  const token = (harness as unknown as { token: string }).token;
  // No remembered workspace or registered project. Desktop supplies a private quick-chat folder.
  const quickChat = join(harness.workspace, "qianji", "quick-chat");
  mkdirSync(quickChat, { recursive: true });
  await page.addInitScript(path => Object.assign(window, { __E2E_QUICK_CHAT_DIR__: path }), quickChat);
  const query = new URLSearchParams({ host: harness.host.baseUrl, token });
  await page.goto(`/?${query}`);
  const setup = page.getByRole("button", { name: "连接模型，开始对话" });
  await expect(setup).toBeVisible();
  await page.getByText("了解常用功能", { exact: true }).click();
  await expect(page.getByRole("button", { name: "填入待办示例" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "你好，我是千机" })).toBeVisible();
  await expect(page.locator('style[data-qj-plugin-style="task-recovery"]').first()).toBeAttached();
  await expect(page.getByRole("button", { name: "梳理项目结构" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("no-model.png") });
  await composer(page).fill("请帮我总结 notes.txt");
  await composer(page).press("Enter");
  await expect(page.getByRole("button", { name: "添加服务商" })).toBeVisible();
  expect(harness.provider.requests).toHaveLength(0);
  await page.getByRole("button", { name: "返回工作区" }).click();
  await expect(composer(page)).toHaveValue("请帮我总结 notes.txt");
  await setup.click();
  await page.getByRole("button", { name: "添加服务商" }).click();
  const editor = page.getByRole("dialog", { name: "添加自定义提供商" });
  await editor.getByPlaceholder("例如 公司网关 或 本地 Ollama").fill("Local First");
  await editor.getByLabel("接口协议").selectOption("openai-completions");
  await editor.getByLabel("API 地址").fill("http://127.0.0.1:11434/v1");
  const model = editor.getByPlaceholder("手动输入模型 ID，回车添加");
  await model.fill("local-first");
  await model.press("Enter");
  const back = page.getByRole("button", { name: "返回对话", exact: true });
  await editor.getByRole("button", { name: "添加", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText("保存失败");
  await expect(back).toHaveCount(0);
  failSave = false;
  failConfigRead = true;
  await editor.getByRole("button", { name: "添加", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.locator(".models-notice")).toContainText("无需重复保存");
  await expect(back).toHaveCount(0);
  await expect(page.getByRole("button", { name: "添加服务商" })).toBeDisabled();
  await expect(page.locator(".models-accordion-card")).toHaveCount(0);
  failConfigRead = false;
  await page.setViewportSize({ width: 800, height: 600 });
  await page.locator(".models-state-box").getByRole("button", { name: "重试" }).click();
  await expect(page.locator('[data-provider-id="local-first"]')).toHaveCount(1);
  await expect(page.locator(".models-notice")).toContainText("确认内容再发送");
  await expect(back).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath("first-model-ready.png") });
  expect(saves).toBe(2);
  await back.click();
  await expect(composer(page)).toHaveValue("请帮我总结 notes.txt");
  await page.screenshot({ path: test.info().outputPath("first-model-return.png") });
  await expect(composer(page)).toBeFocused({ timeout: 2500 });
  await page.keyboard.type("，只列待办");
  await expect(composer(page)).toHaveValue("请帮我总结 notes.txt，只列待办");
  await expect(page.locator(".chip-project")).toHaveAttribute("title", "默认工作区（快速对话）");
  await expect(setup).toHaveCount(0);
  expect(harness.provider.requests).toHaveLength(0);
  expect(promptAttempts).toBe(0);
  await composer(page).press("Enter");
  await expect(page.getByText("消息未发送。请在输入框下方选择模型，再点发送。")).toBeVisible();
  await expect(page.getByText(/session-for-test/)).toHaveCount(0);
  await expect(composer(page)).toHaveValue("请帮我总结 notes.txt，只列待办");
  await page.locator(".composer-card .model-combo").click();
  const picker = page.getByRole("dialog", { name: "选择模型和思考等级" });
  await expect(picker.getByRole("menuitemradio", { name: /local-first/ })).toBeVisible();
  expect(promptAttempts).toBe(1);
  expect(harness.provider.requests).toHaveLength(0);
});
