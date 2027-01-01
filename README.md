<div align="center">

![千机 (Qianji) 品牌横幅](docs/assets/hero-banner.svg)

<h3>千机桌面助手<br/>在 Agent 工作台处理项目，用分身跟进日常任务</h3>

<p>
  <sub>安装版自带本地引擎 · 可连接本地或远程模型 · 支持热重载插件</sub>
</p>

<p>
  <a href="https://github.com/Llllviaaaa/Qianji/stargazers"><img src="https://img.shields.io/github/stars/Llllviaaaa/Qianji?style=flat-square&logo=github&color=0969da" alt="GitHub Stars" /></a>
  <a href="https://github.com/Llllviaaaa/Qianji/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Llllviaaaa/Qianji/ci.yml?branch=master&style=flat-square&logo=githubactions&logoColor=white&label=CI" alt="CI Status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-2563eb?style=flat-square" alt="License: Apache-2.0" /></a>
  <a href="#-windows-快速开始"><img src="https://img.shields.io/badge/Platform-Windows_10%2F11_(x64)-0078D6?style=flat-square&logo=windows&logoColor=white" alt="Platform: Windows" /></a>
  <a href="docs/SYSTEM_DESIGN.md"><img src="https://img.shields.io/badge/Stack-Tauri_2_%2B_React_19_%2B_Bun-6E56CF?style=flat-square" alt="Stack" /></a>
</p>

<p>
  <strong>简体中文</strong> · <a href="README.en.md">English</a>
</p>

<p>
  <a href="#-windows-快速开始">快速开始</a> ·
  <a href="#-一核双态愿景">一核双态</a> ·
  <a href="#-agent-形态">Agent 工作台</a> ·
  <a href="#-分身-bot">分身 Bot</a> ·
  <a href="#-高频指令速查">指令速查</a> ·
  <a href="#-插件与连接器生态">插件生态</a> ·
  <a href="#-从源码构建">从源码构建</a> ·
  <a href="#-架构与安全隐私">架构与安全</a> ·
  <a href="#-文档导航">文档导航</a>
</p>

<br/>

<img src="docs/assets/screenshot-workbench.png" alt="千机 Agent 形态主工作台：对话流内实时生成交互式模拟器，右侧分屏并排展示 Git 行内批注审查与 CodeMirror 6 代码空间" width="100%" />

<sub>Agent 工作台可以在聊天旁并排查看 Git 差异、代码和文件树。</sub>

</div>

---

<a id="-60-秒快速开始"></a>

## 🚀 Windows 快速开始

1. **安装千机**。在 Windows 10 或 11 x64 上，打开 [GitHub 最新发布页](https://github.com/Llllviaaaa/Qianji/releases/latest)，从 Assets 下载文件名以 `_x64-setup.exe` 结尾的安装包，或选用 `.msi`，二选一即可。桌面版需要 WebView2，安装包已包含运行引擎，无需另装 Node.js、Bun 或 Rust。
2. **连接模型**。打开「设置 → 模型」，展开服务商，按提示填写 API 密钥，点「保存并启用」。已有兼容的本地模型服务时，先启动服务，再选择对应预设或「添加自定义提供商」，核对接口协议、API 地址和模型 ID。
3. **测试连接**。展开显示「已启用」的服务商，点「测试连接」核对模型列表。若失败，按提示检查密钥、服务地址和访问权限。点「返回应用」，在输入框右下角选择模型，用下一步的任务确认能收到回复。
4. **试一次文件整理**。在一个新文件夹里放一份不含敏感信息的 `notes.txt`，写下几条带日期的待办。点左侧工作区旁的「打开项目文件夹」，选择该文件夹，把输入框下方的权限设为「只读」，发送下方请求。对照原文检查日期、事项和引文。

> 请读取 notes.txt，按日期从近到远列出待办，每条附上对应原文。没有写日期的放在最后。

千机在本机运行。选择远程模型时，请求和相关文件内容可能发给该服务商。请在模型设置里填写密钥，避免把密钥发到聊天里。

### 试用示例和找回对话（开发版）

- **试一条示例**。在没有历史对话的新项目首页，点「填入待办示例」，试着改一个人名再发送。也可以点「选文件做总结」，选好 `notes.txt`，检查附件和总结要求后再发送。
- **接着上次做**。在同一项目点「新会话」。输入框里没有文字和附件时，点「上次任务」可回到原对话，不会重新发送。找更早的对话，按 <kbd>Ctrl</kbd>+<kbd>K</kbd>，在侧栏输入项目名和标题关键词（如 `华东 账单`），用上下键选中，按回车打开。
- **留好草稿**。切回原项目，可以在新会话里找到未发送的文字和附件。刷新窗口后只能恢复文字，需重新添加附件。关闭窗口前，请另存重要草稿。

---

## 🌓 一核双态愿景

在同一个窗口中，选工作区可以处理项目，选分身可以继续对话。比如先在分身里整理一份项目清单，再到 Agent 工作台查看文件和改动，最后把处理结果带回分身。

```mermaid
flowchart TB
    Core["千机本地引擎 · Harness Host<br/>模型连接 · 定时调度 · 工具与插件"]
    Core --> Agent["Agent 工作台<br/>项目会话 · 文件与终端 · Git 审查"]
    Core --> Bot["分身 Bot<br/>独立记忆与会话 · 群聊 · 定期巡检"]
    Bot <-->|"打开工作台 · 回传摘要"| Agent
```

| 想做的事 | 从哪里开始 |
| --- | --- |
| 看项目结构、改代码、核对差异 | 选择工作区，在 Agent 工作台打开文件、Git 审查或终端 |
| 跟进一件长期事项 | 选择分身，在主聊天继续上次的对话，按需添加预定任务 |
| 把重复操作做成工具 | 在插件市场查找扩展，或用 `@qianji/client` 开发插件 |

千机的插件架构借鉴了 DeepSeek Harness 的 Cordis 微内核设计，并兼容部分 `dsh-better-sidebar` 前端插件。

---

## 🔧 Agent 形态

### 1. 🎨 Intelligent UI：对话里直接“长出”可交互应用

别再对着静态文字和死表格脑补数字了。输入 `/ui <你的想法>` 或让 Agent 调用 `render_ui`，对话流中就能即时渲染**可拖动滑块、实时计算公式、支持筛选排序的交互式微应用**，并一键展开到右侧分屏画布对比版本、导出源码。

<div align="center">
  <img src="docs/assets/screenshot-intelligent-ui.png" alt="Intelligent UI 交互卡片与右侧分屏画布" width="100%" />
  <sub>对话内即时生成成本与缓存模拟器，右侧画布并排调试、查看源码与一键导出</sub>
</div>

- **零脚本声明式引擎 (`declarative`)**：通过结构化声明渲染滑块、开关、下拉控件、实时 `Math.*` 指标卡、柱状/折线/面积/环形图、可搜索数据表与表单，调完参数可一键回填对话继续追问。
- **独立沙箱微应用 (`html`)**：复杂动画、SVG 原理图或 Canvas 物理演示运行在隔离回环沙箱与严格 CSP 之下，自动适配明暗主题，支持版本切换与双向交互回调。

### 2. 🧩 自由分屏工作台 + Git 审查闭环 + `Esc Esc` 时光机

右侧工作台采用类 IDE 的**自由平铺分屏网格**：垂直/水平随意拆分、拖动分割线调比、**按住面板标题栏拖拽停靠或互换位置**，把代码、Diff 审查、Web 预览、画布、侧边对话和终端摆成你最顺手的样子。

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>🔍 Codex 风格 Git Review</strong><br/>
      按未提交、暂存、上一轮快照、分支对比或历史提交查看 Diff；支持 Hunk 级暂存/取消暂存/丢弃，直接在代码行写下<strong>行内批注</strong>批量发给 Agent 修改。
    </td>
    <td width="50%" valign="top">
      <strong>⏪ 无侵入快照 &amp; <code>Esc Esc</code> 时光机</strong><br/>
      每轮改写前自动在私有 Git 引用存档，绝不污染真实 <code>.git/index</code>；按两次 <code>Esc</code> 或 <code>/rewind</code> 三态回退（对话+代码 / 仅对话 / 仅恢复代码），自动保护草稿并支持一键撤销。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>✍️ 精准代码工具 &amp; 零污染真终端</strong><br/>
      内置 CodeMirror 6 多标签编辑与文件树检索；Agent 侧配备 Hashline 行哈希编辑、<code>ripgrep</code> 极速检索与按需 <code>tsc</code> 诊断；多标签 ConPTY 终端可停靠底部或右侧，<strong>终端输出默认绝不自动塞进上下文</strong>。
    </td>
    <td width="50%" valign="top">
      <strong>🌿 Worktree 隔离 &amp; Windows 原生适配</strong><br/>
      一键在独立 Git Worktree 开新任务，多条改动互不冲突；未安装 Git Bash 的 Windows 机器自动回退 <code>powershell</code> 工具，权限与轻量沙箱策略完全一致。
    </td>
  </tr>
</table>

<details>
<summary><b>📸 展开查看：极简新会话起始台（Local / Worktree 切换、分组模型与快捷指令）</b></summary>
<br/>
<div align="center">
  <img src="docs/assets/screenshot-home.png" alt="千机新会话工作台首页" width="96%" />
</div>
</details>

### 3. 🧠 工程级多模型 Agent 内核：跑得久、不偏航、会分工

<table>
  <tr>
    <td width="33%" valign="top">
      <strong>🌐 四大原生协议 + 本地模型</strong><br/>
      原生流式适配 <b>Anthropic</b>（含 Claude 4.6+/5 自适应思考与多断点缓存）、<b>OpenAI Chat &amp; Responses</b>（兼容 DeepSeek / OpenRouter / Ollama / vLLM）与 <b>Google Gemini</b>，随时切换模型与推理强度。
    </td>
    <td width="33%" valign="top">
      <strong>👥 Worktree 隔离并行子代理</strong><br/>
      <code>delegate_task</code> 在同进程内并发派生子代理调研或编码，支持独立 <b>Git Worktree 隔离修改</b>与顺序合入补丁、按角色路由模型、结构化 JSON <code>outputSchema</code> 校验及父会话联动中止。
    </td>
    <td width="33%" valign="top">
      <strong>🛡️ 长对话不“断片”、不死循环</strong><br/>
      逼近上下文窗口自动滑动压缩，超长工具输出自动落盘防撑爆，回退分支可保留死胡同教训；内置工具超时与重复调用提醒，重型工具组按需延迟激活。
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <strong>🎯 长程目标 &amp; 后台进程管控</strong><br/>
      <code>/goal</code> 在输入框顶部固定目标与验收清单，运行中防偏航、收尾前自动核查；支持会话隔离的受管后台进程（<code>bg_process</code>），会话结束自动回收不留孤儿进程。
    </td>
    <td width="33%" valign="top">
      <strong>🧠 渐进式双层记忆 2.0</strong><br/>
      全局与受信任项目记忆独立开关，超长自动转为分节索引目录节省 Token；Agent 写入前强制弹出 Unified Diff 审批；技能中心实时同步 <code>/skill:&lt;name&gt;</code>。
    </td>
    <td width="33%" valign="top">
      <strong>📊 实时成本 &amp; 三端可观测</strong><br/>
      输入框旁实时显示上下文拆解、TTFT、生成速度与离线美元费用估算（<code>/usage</code>）；内置三端闪退与事件循环卡顿取证面板（<code>/logs</code>），一键导出脱敏诊断包。
    </td>
  </tr>
</table>

---

<a id="-bot-形态路线图"></a>

## 🤖 分身 Bot

- 在左侧 **Bots** 里选择分身，打开「主聊天」。每个分身有自己的身份、记忆、会话和预定任务。需要多个分身协作时，可以创建群聊，或让分身之间提问、转交任务。
- 在主分身右侧的「预定任务」里打开 **Heartbeat**，查看巡检记录或选择「暂停巡检」。实际可检查的内容取决于已启用的功能和已授权的连接器。
- 从「更多 → 资源库」打开一个空间，点「在 Agent 工作台中打开」。处理完后从工作台回传摘要，再到分身主聊天核对结果。创建空间会在分身工作区保存本地文档，自动巡检需要另外配置。

**本机与远程执行**。本机任务依赖电脑和千机处于运行状态。分身里的本地电脑模式会在这台电脑上执行操作，请核对所选权限。使用远程桌面时，需要另一台机器提供执行、窗口控制和桌面服务，再配置网关。安装包不附带这些远程服务。详见[远程执行节点](docs/EXECUTION_NODE.md)。

---

## ⚡ 高频指令速查

在输入框里敲 `/` 即可唤起命令菜单，配合 `@` 引用文件、运行中随时发送 `steer` 纠偏或编辑 `followUp` 待办队列：

| 指令 / 快捷键 | 场景效果 |
| :--- | :--- |
| `/ui <需求描述>` | 在对话流和右侧画布生成交互式计算器、图表、筛选表或 HTML 沙箱小应用（`/ui clear` 清空） |
| `/goal <目标>` | 为当前会话固定长程目标与验收清单，运行中防偏航、结束前自动验收 |
| `/review [分支]` | 触发只读代码差异检视并聚焦右侧「审查」面板，支持 Hunk 操作与行内批注 |
| `/rewind` · <kbd>Esc</kbd> <kbd>Esc</kbd> | 打开检查点时光机，三态回退对话与工作区文件，支持草稿恢复与一键撤销 |
| `/side` · `/btw` · <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>S</kbd> | 从当前稳定点一键分叉出右侧临时侧边聊天，追问细节不打断主线程 |
| `/preview` · <kbd>Ctrl</kbd>+<kbd>T</kbd> | 自动探测项目 Web 启动脚本，打开右侧内置预览并一键请 Agent 视觉验收 |
| `/usage` · `/logs` | 查看实时上下文构成/速度/费用详情，或打开三端日志与闪退取证面板 |
| `/skill:<name>` | 调用全局、项目级或插件附带的 `SKILL.md` 工作流技能 |
| <kbd>Ctrl</kbd>+<kbd>J</kbd> | 切换多标签 ConPTY 真实终端（PowerShell 7 / CMD / Git Bash / WSL），亦可停靠至右侧分屏 |

---

## 🔌 插件与连接器生态

### 按功能找设置

打开「设置」后，直接选择「记忆」「技能」或「MCP 服务」。其他功能按「对话与消息」「任务与自动化」「开发工具」和「分身」分组。按 `Ctrl+F`（macOS 使用 `⌘F`）搜索设置，按回车打开第一项。关键词只匹配一个表单选项时，会直接定位到对应的输入框或开关。

| 想做什么 | 从哪里进入 |
| --- | --- |
| 在首页加一个常用按钮 | 点击首页的「自定义」或「添加快捷指令」，填写名称和指令内容，查看预览后保存 |
| 调整费用显示 | 点击输入框旁的百分比 → 费用设置，选择币种并填写换算比例。点面板里的金额只临时切换币种 |
| 调整回退行为 | 打开回退窗口 → 回退选项，或搜索「撤销与回退」，选择是否保留草稿、是否跳过确认 |
| 管理自动化脚本 | 任务与自动化 → 自动化脚本，核对命令和触发时机后开启自动运行 |
| 查看或撤销已保存的授权 | 常用功能 → 权限审批 → 已保存的授权，也可以直接搜「撤销授权」 |
| 给分身启用插件 | 分身 → 分身插件，按名称查找插件 |
| 安装、更新、停用或移除扩展 | 插件 → 插件管理，点插件旁的「设置」可直达对应页面 |

支持普通对话和分身两种用法的用户插件会分别保存选项。打开该插件的设置，点击「编辑分身设置」即可单独修改分身这一侧。插件提供的配置表单支持 `Ctrl+S`（macOS 使用 `⌘S`）保存。

输入 `/skills` 或 `/mcp` 也能直接打开对应页面。MCP 模板只填写命令，请先核对来源和工作目录，再点击「添加并连接」。

### 在市场中找插件

打开 **扩展插件 → 插件市场**，可以直接输入「把 Excel 转成 Markdown」，或在聊天里输入 `/find-plugin 把重复的行删掉`。默认搜索会在本机匹配目录。聊天命令使用随附和已缓存的条目。点击「用模型增强」时，千机会把需求和候选插件说明发给当前模型。

- 在「发现」里查看预览、作者、用法、版本和安装来源。点击心形按钮可在本机收藏。主题页一次启用一款市场主题，停用后恢复默认外观。
- 「更新管理」按当前来源检查市场插件。确认新版本后单独更新插件，保留启用状态。原先通过 Git 或 npm 手动安装的插件仍在「插件管理」中维护。
- 点击来源按钮可添加公开 HTTPS 目录，或选择「仅本地」。离线时可使用随附插件，缓存中的远程插件仍需联网下载。
- **仅运行你信任的代码。** 插件与应用共享执行环境，没有权限沙箱。请在确认前核对代码和来源。

查看[官方插件及主题](https://github.com/Llllviaaaa/Qianji-Plugins)、[开发者投稿指南](https://github.com/Llllviaaaa/Qianji-Plugins/blob/main/CONTRIBUTING.md)和[自定义目录格式](https://github.com/Llllviaaaa/Qianji-Plugins/blob/main/CATALOG.md)。

在千机里，从模型协议到界面面板都是热插拔插件（`builtin` < `user` < `workspace` 三层覆盖），前后端 TypeScript / TSX 修改毫秒级热替换，且在 Agent 运行期间自动延迟 HMR 绝不撕断流式回复。更酷的是，内置 **`qianji_inspect`** 与 **`plugin_manager`** 工具配合离线 `plugin-types/`，**你可以直接用自然语言让千机现场给你写一个新插件、校验类型并热加载进界面**。

<div align="center">
  <img src="docs/assets/screenshot-settings.png" alt="千机连接器与全栈动态插件中心" width="100%" />
  <sub>插件管理与扩展市场</sub>
</div>

### 官方插件示例 (`plugins/*`)

| 官方插件 | 能力速览 | 官方插件 | 能力速览 |
| :--- | :--- | :--- | :--- |
| `question` | `question` 单选/多选/自由补充多题问卷卡片与内联问答摘要 | `permission` | 四态工具审批（本会话允许 / 始终允许 / 附言拒绝）与 `request_permission` |
| `code-review` | `/review` 命令、只读差异检视与文件右键审查 | `quick-prompts` | 首页可自定义的快捷启动指令胶囊 |
| `diagram-viewer` | 对话内 Mermaid / PlantUML 渲染与 `.mmd`/`.puml` 预览 | `session-usage` | 输入框实时上下文拆解、TTFT/TPS 与 `/usage` 费用面板 |
| `goal-tracker` | `/goal` 长程目标控制卡、防偏航提醒与自动验收 | `side-chat` | `/side`、`/btw` 与 `Ctrl+Alt+S` 侧边分支追问 |
| `message-actions` | 助手消息分享、锚点定位高亮与引用追问 | `smart-rewind` | `/rewind` 与 `Esc Esc` 三态时光机回退及一键撤销 |
| `observability` | 三端闪退/卡顿取证、状态栏健康胶囊与 `/logs` 面板 | `web-preview` | 自动识别 Web 框架、`/preview` 与内置浏览器验收 |

同时内置 **MCP 宿主**（STDIO + Streamable HTTP、大型服务按需激活、`list_changed` 热刷新、Resources/Prompts 与 DPAPI 凭据）、[**CDP 浏览器自动化**](packages/browser/README.md)（按会话隔离 Edge/Chrome，默认无头运行）与 [**Windows 原生 Computer Use**](packages/computer/README.md)（默认直接操作指定窗口的控件，不移动系统鼠标）。

> 想扩展千机？前端提供 **48 个类型化、故障隔离的插槽（`ctx.slots`）**（原生侧栏、设置页、工作台标签、菜单、快捷键、Markdown 代码块渲染器、文件预览器、全局浮层等）与稳定 `@qianji/client` SDK，样式经由 `@layer plugin-ui` + `@scope` 严格隔离。详见 **[插件开发指南](skills/qianji-plugin-development/SKILL.md)**。

---

## 🛠 从源码构建

### 环境要求
- **Windows 10 / 11 (x64)**（已预装 WebView2）
- **Node.js >= 22** 与 `npm`
- **Rust stable**（`x86_64-pc-windows-msvc` 工具链）

### 从源码启动或打包

`npm ci` 会自动安装工作区依赖与锁定的 Bun 编译器；开发或打包时自动生成独立单文件 `qianji-harness.exe`（最终用户无需安装 Node.js 或 Bun）。

```powershell
# 1. 克隆并安装依赖
git clone https://github.com/Llllviaaaa/Qianji.git
cd Qianji
npm ci

# 2. 启动桌面端开发模式（自动构建并托管 Harness Host）
npm run tauri -- dev

# 3. 构建 Windows 生产安装包（NSIS / MSI）
npm run tauri -- build
```

### Headless CLI 模式（脚本与自动化集成）

```powershell
npm run prepare:harness-host
.\src-tauri\resources\harness\qianji-harness.exe run --cwd . --model anthropic/claude-sonnet-4-20250514 "梳理当前仓库的模块架构"
```

<details>
<summary><b>🧪 贡献者质量与安全验证门禁（7 项自动化检查，点击展开）</b></summary>

```powershell
npm run scan:secrets            # 扫描工作区与 Git 历史中的潜在硬编码密钥
npm audit --audit-level=high    # 检查 npm 依赖安全漏洞基线
npm run typecheck               # 全量 TypeScript 类型检查（UI / 构建脚本 / packages/* / E2E）
npm run lint                    # ESLint 规范与 ADR 0005 模块依赖边界守卫
npm run test:unit               # Vitest 单元/黄金日志、exe 冒烟、仓库卫生与文档链接检查
npm run test:stress             # Host 高并发会话、高频增量与 HMR 内存泄漏压力测试
npm run test:e2e                # 本机 Edge 驱动真实 Harness Host 的 Playwright E2E 测试

# Rust 侧单元测试
Push-Location src-tauri
cargo test
Pop-Location
```

</details>

---

## 🧱 架构与安全隐私

<div align="center">
  <img src="docs/assets/architecture-diagram.svg" alt="千机三层双进程微内核架构全景图" width="100%" />
</div>

- **React 19 渲染层 (`src/`)**：Zustand 四分片状态树、纯函数转录归约、`@qianji/client` SDK 与 48 个故障隔离插槽，经本地回环 WebSocket JSON-RPC 2.0（`seq` / `liveSeq` 断线续传）直连引擎。
- **Tauri 2 Rust 壳层 (`src-tauri/`)**：专注原生窗口、单实例锁、托盘防休眠、原生 Git/Hunk/PR、ConPTY 终端、流式文件检索、Win32 桌面控制桥以及 Harness Host 进程守护与崩溃退避重启。
- **Harness Host 引擎 (`packages/host`)**：由 `esbuild` + `bun build --compile` 打包为独立 `qianji-harness.exe`，所有模型协议、工具、会话、MCP、定时任务与插件均基于 `@deepseek-ai/cordis` 微内核热插拔编排。

### 🛡️ 诚实的安全与隐私边界

1. **本地存储与凭据加密**：会话（`~/.qianji/sessions`）、FTS5 索引（`~/.qianji/index.sqlite`）全部落盘本地；API Key（`secrets.dat`）与 MCP 凭据（`mcp-secrets.dat`）通过 Windows `CryptProtectData` 按当前登录用户加密，配置里不存明文密钥（[ADR 0013](docs/adr/0013-desktop-settings-and-secrets.md)）。
2. **四档权限门禁 + 轻量沙箱**：`read-only` / `ask` / `workspace-write` / `full-access` 四档策略对 `bash` 与 `powershell` 完全一致，默认禁止 `git push --force`；非全权模式启用 Windows Job Object 轻量沙箱，需要 OS 级强隔离时可在设置中一键导出 `.wsb`（Windows Sandbox）或 `.devcontainer`。
3. **透明的插件信任模型（[ADR 0017](docs/adr/0017-plugin-trust-model.md)）**：启用的插件与宿主同进程运行并具备完整用户权限（无运行时沙箱与 `permissions` 白名单）；项目级插件、配置与记忆必须经用户显式信任（`trusted-workspaces.json`）才会加载，撤销信任即刻释放隔离 Fiber。
4. **桌面控制与定时任务护栏**。桌面观察只读，默认在开始控制窗口前询问一次。不支持后台操作时会停止。只有手动开启本机键鼠权限并选择全屏控制，才会使用系统鼠标和键盘。定时任务仅在本机运行期间触发，自动拒绝确认请求且禁止 `full-access`。

如发现安全漏洞，请遵循 [SECURITY.md](SECURITY.md) 私密报告。

<details>
<summary><b>📦 展开查看：Monorepo 模块速查</b></summary>

<br/>

仓库采用 npm workspaces（`packages/*`）组织，并由 ESLint 与架构守卫测试强制检查依赖方向（[ADR 0005](docs/adr/0005-repository-layout.md)）：

| 模块路径 | 角色定位 | 职责说明 |
| :--- | :--- | :--- |
| `packages/protocol` & `packages/rpc` | 共享协议契约 | JSON-RPC 2.0 消息类型、方法签名、`AppSettings` 契约、脱敏规则与 Host RPC 总线 |
| `packages/kernel` | 微内核编排器 | Cordis 依赖元数据提取、确定性 Kahn 拓扑排序、Fiber 就绪探针与工作区隔离作用域 |
| `packages/host` | 宿主进程入口 | WebServer、PluginManager、客户端 TSX 打包、DPAPI 密钥库、崩溃取证与 `qianji_inspect`/`plugin_manager` |
| `packages/agent` & `packages/agent-loop` | Agent 核心 | Agent 服务契约（含 `agent/before-stop`）、流式增量类型、滑动窗口压缩与确定性多轮推理循环 |
| `packages/llm`, `llm-openai-compat`, `llm-openai-responses`, `llm-anthropic`, `llm-gemini` | 模型适配层 | 统一流式 LLM 接口与凭据抽象，以及四大协议原生流式适配器 |
| `packages/pricing` | 成本可观测性 | 离线模型单价目录及单次调用 / 会话累计美元成本估算 |
| `packages/session`, `session-jsonl`, `session-search-fts` | 会话与检索 | 事件溯源状态模型、分支与 rewind 摘要派生、追加写 JSONL 存储与 SQLite FTS5 全文检索 |
| `packages/tools`, `tool-fs`, `tool-bash`, `tool-guards`, `tool-output` | 工具、保护与沙箱 | 三段式工具管线与 `activate_tools`、Hashline/`rg`/`diagnostics`、Bash/PowerShell 与 `bg_process`、超时/重复守卫及 50K 溢出 |
| `packages/permissions` & `packages/checkpoints` | 权限与快照 | 有序 allow/confirm/block 规则引擎、权限模式管理与无侵入 Git 快照创建/还原 |
| `packages/system-prompt` & `packages/prompt-context` | 提示词组装 | 按序拼接系统提示词、`AGENTS.md`/`CLAUDE.md` 上下文发现与 `SKILL.md` 技能管理 |
| `packages/plan`, `memory`, `hooks`, `commands`, `ui` | 基础能力插件 | 分步计划追踪、渐进式双层记忆 2.0、生命周期脚本钩子、斜杠命令总线与多传输交互通道 |
| `packages/subagents`, `mcp`, `browser`, `computer`, `schedule`, `intelligent-ui` | 高阶扩展插件 | Worktree 子代理、STDIO/HTTP MCP 客户端、CDP 浏览器、Windows 桌面控制、定时调度与生成式 UI |
| `packages/testkit` | 测试工具包 | 确定性脚本化 LLM Mock 提供商（`ScriptedProvider`）与黄金日志测试辅助 |
| `plugins/*` | 官方插件示例 | `question`、`permission`、`code-review`、`diagram-viewer`、`goal-tracker`、`message-actions`、`observability`、`quick-prompts`、`session-usage`、`side-chat`、`smart-rewind`、`web-preview` |
| `src/`（含 `src/sdk/`）& `src-tauri/` | 桌面客户端 | React 19 + Zustand 工作台、`@qianji/client` SDK（`src/sdk/`）与 Tauri 2 Rust 原生壳层 |

</details>

---

## 📚 文档导航

| 文档 | 内容说明 |
| :--- | :--- |
| **[完整系统设计文档 (`docs/SYSTEM_DESIGN.md`)](docs/SYSTEM_DESIGN.md)** | 总体三平面架构、核心子系统序列图、微内核扩展点、前端状态树与本地数据落盘规范 |
| **[架构决策记录 (`docs/adr/README.md`)](docs/adr/README.md)** | 千机架构演进与设计取舍 |
| **[仓库工程与 Agent 规范 (`AGENTS.md`)](AGENTS.md)** | 模块边界、CSS `@layer` 与组件体积预算、插件闭环工作流及 `AppSettings` 三端清单 |
| **[千机插件开发指南 (`skills/qianji-plugin-development/SKILL.md`)](skills/qianji-plugin-development/SKILL.md)** | 客户端插槽、`@qianji/client` SDK、`--qj-*` 语义令牌与插件脚手架模板 |
| **[本地能力边界 (`docs/LOCAL_CAPABILITIES.md`)](docs/LOCAL_CAPABILITIES.md)** | 本地核心能力基线、持续演进方向与明确不做的范围边界 |
| **[远程执行节点 (`docs/EXECUTION_NODE.md`)](docs/EXECUTION_NODE.md)** | 用 `gateway` 命令在另一台机器上搭建 Bot「远程桌面」节点 |
| **[外观扩展](docs/appearance-extensions.md) · [Codex UI 参考](docs/CODEX_UI_REFERENCE.md)** | 自定义主题与状态感知精灵图虚拟形象/桌宠格式、工作台交互参考 |
| **[依赖安全基线](docs/DEPENDENCY_SECURITY.md) · [发布清单](docs/RELEASING.md) · [贡献指南](CONTRIBUTING.md)** | RustSec/npm 审计基线、版本发布与签名流程、PR 提交流程 |

> [!NOTE]
> - **平滑迁移**：千机在 v0.3 之前原名 *Pi Desktop*，首次启动时会自动将旧版 `~/.pid` 数据与 `%APPDATA%/pid-desktop` 设置无损迁移至 `~/.qianji` 与 `%APPDATA%/qianji`。
> - **独立开源声明**：千机是独立的开源项目，与 OpenAI、Anthropic、Google、DeepSeek 或 MuseAI 无隶属或背书关系；文中提及的 Codex、Claude Artifacts、Grok、DSH 或 MuseAI 仅用于说明架构与交互范式参考。

---

<div align="center">

基于 [Apache License 2.0](LICENSE) 开源发布 · 第三方组件声明请参阅 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

欢迎点 ⭐ **Star** 关注千机的后续更新！

</div>
