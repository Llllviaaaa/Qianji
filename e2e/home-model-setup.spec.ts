import { test, composer, expect } from "./fixtures.ts";

test("an empty home offers model settings and preserves the draft when a keyless model is added", async ({ page, harness }) => {
  // Hide only this fixture's injected adapter. Settings and provider.save still use the real host.
  await page.routeWebSocket(/\/rpc(?:\?|$)/, socket => {
    const server = socket.connectToServer();
    const lookups = new Set<number | string>();
    socket.onMessage(message => {
      if (typeof message === "string") {
        const request = JSON.parse(message);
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
  const query = new URLSearchParams({ host: harness.host.baseUrl, token, workspace: harness.workspace });
  await page.goto(`/?${query}`);
  const setup = page.getByRole("button", { name: "连接模型，开始对话" });
  await expect(setup).toBeVisible();
  await composer(page).fill("请帮我总结 notes.txt");
  await setup.click();
  await page.getByRole("button", { name: "添加自定义提供商" }).click();
  const editor = page.getByRole("dialog", { name: "添加自定义提供商" });
  await editor.getByPlaceholder("例如 公司网关 或 本地 Ollama").fill("Local First");
  await editor.getByLabel("接口协议").selectOption("openai-completions");
  await editor.getByLabel("API 地址").fill("http://127.0.0.1:11434/v1");
  const model = editor.getByPlaceholder("手动输入模型 ID，回车添加");
  await model.fill("local-first");
  await model.press("Enter");
  await editor.getByRole("button", { name: "添加", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.getByRole("button", { name: "返回应用" }).click();
  await expect(composer(page)).toHaveValue("请帮我总结 notes.txt");
  await expect(page.locator(".chip-project")).toHaveAttribute("title", harness.workspace);
  await expect(setup).toHaveCount(0);
  expect(harness.provider.requests).toHaveLength(0);
});
