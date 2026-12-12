# @qianji/browser

内置浏览器工具：通过 Chrome DevTools 协议驱动 Edge、Chrome 或 Chromium，见 [ADR 0012](../../docs/adr/0012-browser.md)。

- 工具（共 11 个，统一归入 `group: "browser"` 且 `deferred: true`，需通过 `activate_tools` 激活）：`browser_navigate`、`browser_inspect`、`browser_screenshot`、`browser_click`、`browser_type`、`browser_press`、`browser_scroll`、`browser_select`、`browser_wait`、`browser_tabs`、`browser_upload`。
- 每个 agent 会话各自拥有一个浏览器实例（`driver.ts` 接收工作区、profile 目录和可执行文件路径），首次使用时启动；上传与下载限制在该会话目录内；空闲 `idleMinutes`（默认 10 分钟）后自动关闭，页面变化通过 `{ type: "browser" }` 实时增量（`session.delta`）通知前端。
- 只读会话中拒绝交互操作；其余情况下交互操作需通过 `ui.confirm` 确认，除非会话为 `full-access` 或 `confirmActions` 为 `false`。
- 注册 `/browser-diagnose` 斜杠指令，检查本机检测到的浏览器可执行文件及当前配置状态。

## 后台操作

默认使用无头浏览器。点击、键入和滚动都直接发送到千机自己的网页，用户可以同时使用桌面鼠标和键盘。无头模式为新标签分配独立的离屏窗口，避免浏览器暂停后台页面的绘制。若显式设置 `headless: false`，首次启动会打开可见窗口。千机在后台新建标签，切换时只改变自己的操作目标。`browser_tabs` 的星号表示千机当前操作的标签。

同一会话按顺序完成选择标签、执行动作和截图。普通动作会等待页面稳定，发生跳转时等待新页面可交互。若内容由延迟请求加载，可以使用 `browser_wait` 或再次调用 `browser_inspect`。输入时传入 `ref` 会替换指定输入框的值，省略 `ref` 会在当前光标处插入文字。

优先用 `browser_inspect` 给出的编号点击。千机通过 [Playwright Core](https://playwright.dev/docs/actionability) 连接自己启动的浏览器，只操作与所选标签编号一致的页面。按钮暂时被遮挡、禁用或仍在移动时，Playwright 最多等待 2.5 秒。等待可以取消。没有可用编号时才考虑明确指定网页坐标，千机不会在编号操作失败后自动改点坐标。提交、付款等操作要核对页面实际结果，超时后先检查页面，避免重复提交。

同一节点在页面上重新排序时保留编号。更换文档或新开标签后，请读取该页面的编号。指定输入框时使用 Playwright 的 `fill`，在已有光标处追加文字时使用浏览器自身的 `Input.insertText`。新添加的 Playwright MCP 预设也默认无头运行，手工配置和既有 MCP 服务保持原样。

## 配置

配置（`Config` / `harness.json` 的 `browser` 段）：`{ enabled?, headless?, confirmActions?, profileDir?, executable?, idleMinutes? }`。

## 本机验证

在装有 Edge 或 Chrome 的电脑上，从仓库根目录运行以下命令。第一项使用临时浏览器，检查正常、短暂遮挡、暂时禁用、永久遮挡和永久禁用五种场景。Windows 下还会采样系统鼠标和前台窗口，测试中手工移动鼠标或切换窗口会触发失败。后两项构建并验证 Windows 单文件 Host 内的导航、文本输入、点击和清理。

```powershell
npm run test:browser-background -- --runs=5
npm run prepare:harness-host
node scripts/test-harness-host.mjs --browser
```
