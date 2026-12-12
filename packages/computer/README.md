# @qianji/computer

千机默认通过 Windows UI Automation 在后台操作一个指定窗口。桌面原生助手以 `<helper> --computer-helper` 运行，见 [ADR 0011](../../docs/adr/0011-computer-and-schedule.md)。网页优先使用[隔离浏览器](../browser/README.md)。

## 后台操作

用 `activate_tools` 激活 `computer` 工具组。

1. 调用 `computer_sources` 列出窗口及屏幕范围。这一步不会截图。
2. 用 `computer_start({sourceId: "window:42", mode: "control"})` 选择窗口，替换为实际编号。仅查看时指定 `observe`。用 `computer_state` 查看当前会话。
3. 调用 `computer_inspect` 获取控件编号和可用操作。默认每页最多 80 项，可按提示传入 `offset` 继续查看，最多读取前 500 项。需要图片时传 `includeScreenshot: true` 或调用 `computer_screenshot`。窗口截图只取该窗口的画面，失败时不会裁剪覆盖它的桌面。
4. `computer_click({ref})` 调用按钮、勾选或选择控件。`computer_type({ref, text})` 替换可编辑字段的值。对 `scroll_y` 控件调用 `computer_scroll({ref, deltaY})`，正数向下、负数向上，绝对值达到 360 时滚动一页。对 `scroll` 项省略 `deltaY` 可将其滚入视野。点击、滚动后重新检查控件。
5. 调用 `computer_stop` 结束控制并取消排队操作。已经交给应用的操作无法撤销。

每次操作都核对窗口句柄和进程号，在该窗口的控件树中重新查找编号。千机会关闭 UI Automation 的自动聚焦，不移动系统鼠标，也不向前台应用发送按键。应用自身仍可能打开对话框。自绘控件、禁用控件、密码输入框等可能无法操作，失败时不会自动改用全屏控制。

操作后，千机会读取输入框的实际值、勾选状态、选中状态或纵向滚动位置。状态不符时只会短暂复查，不会重发动作。核对输入时不会在回执里附上输入内容。只有确认输入成功后，才保留同一表单中的控件编号。应用若没有提供有效的控件标识，千机会跳过该控件。

| `details.verified` | 含义 |
| --- | --- |
| `true` | 读取的控件状态符合预期。仍需单独确认业务结果。 |
| `false` | 状态不符。工具返回错误，请重新检查窗口。 |
| `null` | 无法核实结果。普通按钮调用和滚入视野通常只能确认已发送请求。先检查窗口，避免重复操作。 |

## 权限与兼容模式

每个 Agent 会话单独授权，切换目标会撤销原授权。只读会话不能控制。默认在开始控制前通过 `ui.confirm` 询问一次，完全访问或关闭 `confirmActions` 时免询问。

默认只能观察屏幕。旧应用需要系统键鼠时，可在「本机桌面控制」中手动开启「允许使用本机鼠标和键盘」，再明确选择 `screen:primary` 控制会话。此时才可使用绝对坐标、`computer_move` 和 `computer_key`。窗口控制始终使用后台通道。

独立 Host 使用用户级 `harness.json` 的 `computer` 段，支持 `enabled`、`helper`、`confirmActions` 和默认关闭的 `allowPhysicalInput`。未配置 `helper` 时 Host 会读取环境变量 `QIANJI_COMPUTER_HELPER`。

## 本机验证

构建调试版后，在 Windows 交互桌面上执行以下命令。脚本只操作临时测试窗体，检查写入、按钮、错误进程号、窗口激活和鼠标坐标。`-IncludeHost` 会额外通过 Bun 和真实工具注册链路运行五轮中文输入与点击。测试时手动移动鼠标或切换窗口也会触发失败。

```powershell
pwsh -NoProfile -STA -File scripts/test-computer-background.ps1 -Helper src-tauri/target/debug/qianji.exe -IncludeHost
```
