import { answer, composer, expect, send, test, textReply } from "./fixtures.ts";

test("wrapped text grows on resize and stays bounded when the draft is long", async ({ app }) => {
  const input = composer(app);
  const height = () => input.evaluate(el => el.clientHeight);
  await input.fill("输入框调整大小".repeat(18));
  await expect.poll(height).toBeGreaterThan(54);
  const wide = await height();
  await app.setViewportSize({ width: 820, height: 610 });
  await expect.poll(height).toBeGreaterThan(wide);
  await input.fill("多行草稿\n".repeat(50));
  await expect.poll(height).toBe(160);
  const native = await input.evaluate(el => ({
    supported: CSS.supports("field-sizing", "content"),
    inlineHeight: (el as HTMLTextAreaElement).style.height,
  }));
  if (native.supported) expect(native.inlineHeight).toBe("");
  await input.fill("");
  await expect.poll(height).toBeLessThan(wide);
});

test("a pending @ lookup never inserts a previous file or submits unfinished text", async ({ app, harness }) => {
  const input = composer(app);
  await input.fill("@note");
  const menu = app.getByRole("listbox", { name: "引用文件" });
  await expect(menu).toContainText("notes.txt");
  // Hold the next request so the assertion is independent of machine speed and debounce timing.
  const release = await app.evaluateHandle(() => {
    const { __TAURI_INTERNALS__: tauri } = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: unknown) => Promise<unknown> };
    };
    let resume = () => {};
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const invoke = tauri.invoke;
    tauri.invoke = async (command, args) => {
      if (command === "search_workspace_files") await gate;
      return invoke(command, args);
    };
    return resume;
  });
  try {
    await input.fill("@missing");
    await expect(menu).toHaveAttribute("aria-busy", "true");
    await expect(menu.getByRole("option")).toHaveCount(0);
    await input.press("Enter");
    const submit = app.locator(".send-button");
    await expect(submit).toBeDisabled();
    await submit.click({ force: true });
    await expect(input).toBeFocused();
    await expect(menu).toHaveAttribute("aria-busy", "true");
    await expect(input).toHaveValue("@missing");
    await expect(submit).toBeDisabled();
  } finally {
    await release.evaluate(resume => resume());
  }
  await expect(menu).toContainText("没有匹配的文件");
  await expect(app.locator(".send-button")).toBeEnabled();
  await input.press("Escape");
  await expect(menu).toHaveCount(0);
  await input.fill("@note");
  await expect(menu).toContainText("notes.txt");
  await input.press("Enter");
  await expect(input).toHaveValue("@notes.txt ");
  expect(harness.provider.requests).toHaveLength(0);
});

test("while an image is being pasted, Enter and the send button cannot omit it", async ({ app, harness }) => {
  const input = composer(app);
  await input.fill("看一下这张图");
  const release = await input.evaluateHandle(element => {
    const original = FileReader.prototype.readAsDataURL;
    let resume = () => {};
    FileReader.prototype.readAsDataURL = function(blob) {
      resume = () => original.call(this, blob);
    };
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File(["fixture"], "demo.png", { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    FileReader.prototype.readAsDataURL = original;
    return resume;
  });
  const submit = app.locator(".send-button");
  try {
    await expect(submit).toBeDisabled();
    await expect(app.getByText("正在读取附件…")).toBeVisible();
    await input.press("Enter");
    await expect(input).toHaveValue("看一下这张图");
  } finally {
    await release.evaluate(resume => resume());
  }
  await expect(submit).toBeEnabled();
  await app.getByRole("button", { name: "移除附件 demo.png" }).click();
  await expect(input).toHaveValue("看一下这张图");
  expect(harness.provider.requests).toHaveLength(0);
});

test("queue a follow-up by mouse while keeping Stop accessible", async ({ app, harness }) => {
  let resume = () => {};
  const gate = new Promise<void>(resolve => { resume = resolve; });
  harness.provider.push(async function* (_request, signal) {
    signal.addEventListener("abort", resume, { once: true });
    yield { type: "text-delta", index: 0, text: "正在处理第一条" };
    await gate;
    yield { type: "finish", reason: "stop" };
  }, textReply("已收到下一条"));
  try {
    await send(app, "第一条");
    await expect(answer(app, "正在处理第一条")).toBeVisible();
    await app.getByRole("button", { name: /^运行中发送/ }).click();
    await app.getByRole("menuitemradio", { name: /排队到下一轮/ }).click();
    await composer(app).fill("下一条");
    await expect(app.locator(".stop-button")).toBeVisible();
    await app.locator(".send-button").click();
    await expect(composer(app)).toHaveValue("");
    expect(harness.provider.requests).toHaveLength(1);
  } finally {
    resume();
  }
  await expect(answer(app, "已收到下一条")).toBeVisible();
  expect(harness.provider.requests).toHaveLength(2);
});
