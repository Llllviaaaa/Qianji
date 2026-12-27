<div align="center">

![Qianji Banner](docs/assets/hero-banner.svg)

<h3>Qianji for Windows<br/>Work on projects with Agent and follow up with Bots</h3>

<p>
  <sub>Bundled runtime · Local or remote models · Hot-reload plugins</sub>
</p>

<p>
  <a href="https://github.com/Llllviaaaa/Qianji/stargazers"><img src="https://img.shields.io/github/stars/Llllviaaaa/Qianji?style=flat-square&logo=github&color=0969da" alt="GitHub Stars" /></a>
  <a href="https://github.com/Llllviaaaa/Qianji/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Llllviaaaa/Qianji/ci.yml?branch=master&style=flat-square&logo=githubactions&logoColor=white&label=CI" alt="CI Status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-2563eb?style=flat-square" alt="License: Apache-2.0" /></a>
  <a href="#-windows-quick-start"><img src="https://img.shields.io/badge/Platform-Windows_10%2F11_(x64)-0078D6?style=flat-square&logo=windows&logoColor=white" alt="Platform: Windows" /></a>
  <a href="docs/SYSTEM_DESIGN.md"><img src="https://img.shields.io/badge/Stack-Tauri_2_%2B_React_19_%2B_Bun-6E56CF?style=flat-square" alt="Stack" /></a>
</p>

<p>
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

<p>
  <a href="#-windows-quick-start">Quick Start</a> ·
  <a href="#-dual-mode-vision">Two Modes</a> ·
  <a href="#-agent-mode">Agent Mode</a> ·
  <a href="#-bot-mode">Bot Mode</a> ·
  <a href="#-command-cheat-sheet">Cheat Sheet</a> ·
  <a href="#-plugins--connectors">Plugins</a> ·
  <a href="#-build-from-source">Build from Source</a> ·
  <a href="#-architecture--security">Architecture &amp; Security</a> ·
  <a href="#-documentation">Docs</a>
</p>

<br/>

<img src="docs/assets/screenshot-workbench.png" alt="Qianji Agent Mode Workbench: live interactive simulator in chat alongside split-tile Git inline-comment review and CodeMirror 6 workspace" width="100%" />

<sub>The Agent workbench shows chat, Git diffs, code and the file tree side by side.</sub>

</div>

---

<a id="-60-second-quick-start"></a>

## 🚀 Windows Quick Start

1. **Install Qianji.** On Windows 10 or 11 x64, open the [latest GitHub release](https://github.com/Llllviaaaa/Qianji/releases/latest). Under Assets, run either the installer ending in `_x64-setup.exe` or the `.msi`. The desktop app requires WebView2 and bundles its runtime. You can skip installing Node.js, Bun and Rust.
2. **Connect a model.** Open **设置 → 模型** (Settings → Models), expand your provider, enter the API key if required and click **保存并启用** (Save and enable). For a compatible local model server, start it first. Choose its preset or **添加自定义提供商** (Add custom provider) and check the protocol, API address and model ID.
3. **Test the connection.** Expand the provider marked **已启用** (Enabled) and click **测试连接** (Test connection) to check the model list. If the check fails, review the key, server address and access permissions. Click **返回应用** (Back to app) and select a model in the bottom right of the composer. Use the next task to confirm you get a reply.
4. **Try a file task.** In a new folder, create `notes.txt` with a few dated tasks and no private information. Click **打开项目文件夹** (Open project folder) next to the workspace list, select that folder and set the composer permission to **只读** (Read only). Send the request below and compare the dates, tasks and quotes with your file.

> Read notes.txt and list the tasks in chronological order. Quote the source line for each task. Put undated tasks last.

Qianji runs on your PC. When you use a remote model, the provider may receive your prompt and relevant file content. Enter API keys only in model settings.

### Start and resume tasks in the development build

- **Try a sample.** On the home screen of a project with no previous chats, click **填入待办示例** (Insert sample task list). Change a name before sending. Or click **选文件做总结** (Choose a file to summarize), select `notes.txt` and review the attachment and prompt before sending.
- **Pick up where you left off.** Click **新会话** (New chat) in the same project. With an empty composer and no attachments, click **上次任务** (Last task) to reopen the conversation without resending anything. To find an older chat, press <kbd>Ctrl</kbd>+<kbd>K</kbd> and type a project name and a word from the title in the sidebar, such as `East invoices`. Use the arrow keys to select a result and press Enter.
- **Keep your draft.** Switch back to a project to find its unsent text and attachments in the new chat. Reloading the window can restore only the text. Add the attachments again before sending. Save important drafts elsewhere before closing the window.

---

## 🌓 Dual-Mode Vision

Select a workspace to work on a project or a Bot to continue a conversation in the same window. For example, organize a project checklist with a Bot, review the files and changes in the Agent workbench and send a summary back to the Bot.

```mermaid
flowchart TB
    Core["Qianji local engine · Harness Host<br/>Models · Scheduling · Tools and plugins"]
    Core --> Agent["Agent workbench<br/>Project threads · Files and terminals · Git review"]
    Core --> Bot["Bots<br/>Separate memories and chats · Groups · Periodic checks"]
    Bot <-->|"Open workbench · Return summary"| Agent
```

| Goal | Where to start |
| --- | --- |
| Explore a project, change code or review a diff | Select a workspace and open a file, Git review or terminal in the Agent workbench |
| Follow a task over time | Pick a Bot, continue its main chat and add a scheduled task if needed |
| Turn a repeated action into a tool | Search the plugin marketplace or build a plugin with `@qianji/client` |

Qianji draws on the Cordis microkernel design of DeepSeek Harness and supports some `dsh-better-sidebar` client plugins.

---

## 🔧 Agent Mode

### 1. 🎨 Intelligent UI: Live Interactive Apps Born Inside Chat

Stop squinting at static markdown tables. Run `/ui <idea>` or let the agent call `render_ui` to generate **interactive sliders, real-time formula calculators, filterable data tables, or Canvas simulations** inline — then expand them onto the split-pane Canvas to compare versions or export source code.

<div align="center">
  <img src="docs/assets/screenshot-intelligent-ui.png" alt="Intelligent UI interactive card and right Canvas pane" width="100%" />
  <sub>Generate live cost &amp; cache simulators inline, then dock them side-by-side in the Canvas to iterate and export.</sub>
</div>

- **Zero-JS Declarative Engine (`declarative`)**: Sliders, toggles, selects, live `Math.*` metric cards, bar/line/area/donut charts, searchable tables, and forms that send your adjusted state back into chat.
- **Isolated HTML Sandbox (`html`)**: Self-contained HTML/CSS/SVG/Canvas mini-apps served from an isolated loopback origin with strict CSP, theme adaptation, version history, and two-way prompt bridging.

### 2. 🧩 Split-Tile Workbench, Git Review & `Esc Esc` Time Machine

The right workbench is a **free-tiling multi-pane grid**: split panes vertically or horizontally, drag sashes to resize, **drag any pane header to dock or swap positions**, or maximize a single panel when reviewing closely.

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>🔍 Codex-Style Git Review &amp; PR Loop</strong><br/>
      Inspect uncommitted, staged, last-turn checkpoint, branch, or commit diffs; stage/unstage/revert individual hunks; drop <strong>inline diff comments</strong> to send back to the agent in batch; draft PRs via local <code>gh</code> CLI and feed CI failures straight back into chat.
    </td>
    <td width="50%" valign="top">
      <strong>⏪ Non-Invasive Checkpoints &amp; <code>Esc Esc</code> Rewind</strong><br/>
      Every writable turn snapshots your repo under private Git refs without touching <code>.git/index</code>. Press <code>Esc Esc</code> or run <code>/rewind</code> for 3-way restore (chat + code / chat only / code only) with draft recovery and one-click undo.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>✍️ Precision Code Tools &amp; Clean Terminals</strong><br/>
      Multi-tab CodeMirror 6 editor and streaming file search; Hashline content-hash edits, <code>ripgrep</code> search, and on-demand <code>tsc</code> diagnostics; multi-tab ConPTY terminal dockable bottom or right whose output <strong>never pollutes model context</strong> unless explicitly sent.
    </td>
    <td width="50%" valign="top">
      <strong>🌿 Managed Worktrees &amp; Windows-Native Polish</strong><br/>
      Start isolated tasks in Git worktrees so parallel changes never collide. On Windows machines without Git Bash, Qianji automatically falls back to a native <code>powershell</code> tool with full permission and sandbox parity.
    </td>
  </tr>
</table>

<details>
<summary><b>📸 Expand: Minimal New-Session Home (Local / Worktree selector, grouped models &amp; quick starters)</b></summary>
<br/>
<div align="center">
  <img src="docs/assets/screenshot-home.png" alt="Qianji New Session Home & Composer" width="96%" />
</div>
</details>

### 3. 🧠 Engineering-Grade Multi-Model Agent Core

<table>
  <tr>
    <td width="33%" valign="top">
      <strong>🌐 4 Native Protocols + Local LLMs</strong><br/>
      First-class streaming for <b>Anthropic</b> (Claude 4.6+/5 adaptive thinking &amp; multi-breakpoint caching), <b>OpenAI Chat &amp; Responses</b> (DeepSeek, OpenRouter, Ollama, vLLM), and <b>Google Gemini</b> — switch models and effort mid-chat.
    </td>
    <td width="33%" valign="top">
      <strong>👥 Isolated Worktree Subagents</strong><br/>
      <code>delegate_task</code> spawns concurrent in-process child agents with optional <b>Git Worktree isolation</b> and ordered patch merging, role-based model routing, structured JSON <code>outputSchema</code> validation, and linked parent abort.
    </td>
    <td width="33%" valign="top">
      <strong>🛡️ Long-Context Resilience</strong><br/>
      Proactive sliding-window compaction before hitting context limits, automatic disk spilling for oversized tool output, dead-end branch summaries on rewind, per-call timeout &amp; repeat-loop guards, and lazy tool activation.
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <strong>🎯 Long-Horizon Goals &amp; Background Processes</strong><br/>
      Use <code>/goal</code> to pin an objective and acceptance checklist above the composer with anti-drift &amp; pre-stop audits; run session-scoped background servers (<code>bg_process</code>) automatically reaped when sessions close.
    </td>
    <td width="33%" valign="top">
      <strong>🧠 Progressive Memory 2.0 &amp; Skills</strong><br/>
      Separate toggles for global and workspace-trusted project memory; large files auto-switch to compact indexed mode and require unified-diff approval before writes. Manage <code>SKILL.md</code> playbooks as live <code>/skill:&lt;name&gt;</code> commands.
    </td>
    <td width="33%" valign="top">
      <strong>📊 Live Cost &amp; Crash Forensics</strong><br/>
      Track live context breakdown, TTFT, throughput, and offline USD cost beside the composer (<code>/usage</code>), plus cross-plane crash &amp; event-loop stall forensics (<code>/logs</code>) with redacted diagnostic zip export.
    </td>
  </tr>
</table>

---

<a id="-bot-mode-roadmap"></a>

## 🤖 Bot Mode

- Select a Bot under **Bots** in the sidebar and open **主聊天** (Main chat). Each Bot has its own persona, memory, conversations and schedules. You can create a group chat or have Bots ask each other questions and hand off work.
- In the primary Bot’s right panel, open **Heartbeat** under **预定任务** (Scheduled tasks) to review past checks or click **暂停巡检** (Pause checks). Available checks depend on the features you enable and connectors you authorize.
- Open a space under **更多 → 资源库** (More → Library) and select **在 Agent 工作台中打开** (Open in Agent workbench). After reviewing the task, send a summary back and check it in the Bot’s main chat. Creating a space saves a local document in the Bot workspace. Configure periodic checks separately.

**Local and remote execution.** Local tasks depend on your PC and Qianji staying awake and running. In local computer mode, check the permissions before letting the Bot act on this PC. Remote desktop requires a second machine running execution, window control and desktop services behind a gateway. You provide those services separately. See the [remote execution node guide](docs/EXECUTION_NODE.md) in Chinese.

---

## ⚡ Command Cheat Sheet

Type `/` in the composer for live command discovery, `@` to reference workspace files, or inject live `steer` corrections and reorder `followUp` items mid-run:

| Command / Shortcut | What It Does |
| :--- | :--- |
| `/ui <description>` | Generate an interactive calculator, chart, filterable table, or HTML sandbox mini-app (`/ui clear` resets) |
| `/goal <objective>` | Pin a session objective and acceptance checklist above the composer with anti-drift & auto-audit checks |
| `/review [branch]` | Run a read-only diff review and focus the right Review pane with hunk actions & inline diff comments |
| `/rewind` · <kbd>Esc</kbd> <kbd>Esc</kbd> | Open the checkpoint time machine for 3-way conversation/code restore, draft recovery, and undo |
| `/side` · `/btw` · <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>S</kbd> | Fork a temporary side chat from the latest settled checkpoint without interrupting your main thread |
| `/preview` · <kbd>Ctrl</kbd>+<kbd>T</kbd> | Auto-detect your web framework/dev script, open the built-in browser preview, and ask the agent to verify |
| `/usage` · `/logs` | Inspect live context breakdown, TTFT/TPS, and session spend, or open the cross-plane observability panel |
| `/skill:<name>` | Invoke user, workspace, or plugin-bundled `SKILL.md` playbooks |
| <kbd>Ctrl</kbd>+<kbd>J</kbd> | Toggle the multi-tab ConPTY terminal (PowerShell 7 / CMD / Git Bash / WSL), also dockable in the right grid |

---

## 🔌 Plugins & Connectors

### Find a plugin

Open the plugin marketplace and describe a task, or type `/find-plugin remove duplicate lines` in chat. Search runs locally. The chat command uses bundled and cached listings. Optional model ranking sends the task and candidate descriptions to the selected model.

Preview a plugin, save it as a favorite, switch themes or review available updates by source. The source menu accepts public HTTPS indexes and offers a local-only mode. Bundled plugins work offline. Downloading remote plugins still requires a network connection. Only enable code you trust. Plugins run without a permissions sandbox.

Browse the [official directory](https://github.com/Llllviaaaa/Qianji-Plugins), [submission guide](https://github.com/Llllviaaaa/Qianji-Plugins/blob/main/CONTRIBUTING.md) and [catalog format](https://github.com/Llllviaaaa/Qianji-Plugins/blob/main/CATALOG.md).

Every layer of Qianji is hot-pluggable (`builtin` < `user` < `workspace`) with millisecond TypeScript/TSX hot reload — and file-watch HMR automatically defers while an agent turn is streaming so nothing ever gets interrupted mid-response. With built-in **`qianji_inspect`** and **`plugin_manager`** plus offline `plugin-types/`, **you can even ask Qianji in plain language to author, verify, and hot-mount a new plugin for you on the spot**.

<div align="center">
  <img src="docs/assets/screenshot-settings.png" alt="Qianji Connectors and Full-Stack Dynamic Plugin Hub" width="100%" />
  <sub>Unified Plugins Hub: manage core capabilities, bundled plugins, MCP servers, and live hot-reload extensions.</sub>
</div>

### Bundled plugin examples (`plugins/*`)

| Plugin | What It Adds | Plugin | What It Adds |
| :--- | :--- | :--- | :--- |
| `question` | Multi-step single/multi-select `question` dialog & inline Q&A card | `permission` | 4-way approval (session/always allow & deny feedback) + `request_permission` |
| `code-review` | `/review`, read-only diff tool & file context review | `quick-prompts` | Customizable home-screen quick starter pills |
| `diagram-viewer` | Inline Mermaid / PlantUML rendering & `.mmd`/`.puml` viewer | `session-usage` | Live context breakdown, TTFT/TPS & `/usage` cost card |
| `goal-tracker` | `/goal` dock banner, anti-drift & pre-stop verification | `side-chat` | `/side`, `/btw`, and `Ctrl+Alt+S` forked side thread |
| `message-actions` | Share, anchor-highlight & quote-reply on assistant messages | `smart-rewind` | `/rewind` & `Esc Esc` 3-way time-machine rewind + undo |
| `observability` | Cross-plane crash/stall forensics, status pill & `/logs` panel | `web-preview` | Web framework detector, `/preview` & visual verification |

Also ships out of the box with a **full MCP host** (STDIO + Streamable HTTP, auto-deferral for large servers, `list_changed` live refresh, Resources/Prompts & DPAPI secrets), **CDP Browser Automation** (per-session isolated Edge/Chrome instances), and **Windows Computer Use** (read-only observation + approval-gated input).

> Building a plugin? Extend the UI across **46 typed, fault-isolated slots (`ctx.slots`)** (native sidebar, settings pages, workbench tabs, menus, shortcuts, Markdown fences, file viewers, overlays) via `@qianji/client` with `@layer plugin-ui` + `@scope` CSS isolation. See the **[Plugin Development Guide](skills/qianji-plugin-development/SKILL.md)**.

---

## 🛠 Build from Source

### Prerequisites
- **Windows 10 / 11 (x64)** with **WebView2** (pre-installed on modern Windows)
- **Node.js >= 22** and `npm`
- **Rust stable** (`x86_64-pc-windows-msvc` toolchain)

### Run or Build from Source

`npm ci` installs workspace dependencies and the pinned Bun compiler. Tauri dev/build automatically compiles the standalone `qianji-harness.exe` so end users never need Node.js or Bun installed.

```powershell
# 1. Clone and install dependencies
git clone https://github.com/Llllviaaaa/Qianji.git
cd Qianji
npm ci

# 2. Launch desktop dev mode (auto-builds & supervises Harness Host)
npm run tauri -- dev

# 3. Build production Windows installers (NSIS / MSI)
npm run tauri -- build
```

### Headless CLI Mode (Scripts & CI Automation)

```powershell
npm run prepare:harness-host
.\src-tauri\resources\harness\qianji-harness.exe run --cwd . --model anthropic/claude-sonnet-4-20250514 "Summarize the repository architecture"
```

<details>
<summary><b>🧪 Contributor Verification Gates (7 Automated Checks — click to expand)</b></summary>

```powershell
npm run scan:secrets            # Scan working tree & Git history for leaked credentials
npm audit --audit-level=high    # Verify npm dependency security baseline
npm run typecheck               # Type-check UI, build scripts, packages/*, and E2E suites
npm run lint                    # Enforce code quality & ADR 0005 module boundary guardrails
npm run test:unit               # Run Vitest unit/golden tests, exe smoke, hygiene & doc-links
npm run test:stress             # Run Host concurrency, high-frequency delta & HMR leak tests
npm run test:e2e                # Run Playwright E2E tests in Edge against a real Harness Host

# Rust unit tests
Push-Location src-tauri
cargo test
Pop-Location
```

</details>

---

## 🧱 Architecture & Security

<div align="center">
  <img src="docs/assets/architecture-diagram.svg" alt="Qianji Three-Plane Microkernel Architecture" width="100%" />
</div>

- **React 19 Renderer (`src/`)**: 4-slice Zustand store, pure transcript reducer, `@qianji/client` SDK, and 46 fault-isolated slots connected over loopback WebSocket JSON-RPC 2.0 with lossless `seq`/`liveSeq` resume.
- **Tauri 2 Rust Shell (`src-tauri/`)**: Native window, single-instance lock, tray & prevent-sleep, Git/Hunk/PR engine, ConPTY terminals, streaming file search, Win32 computer helper, and Harness Host crash-backoff supervision.
- **Harness Host (`packages/host`)**: Single compiled executable (`qianji-harness.exe`) powered by `@deepseek-ai/cordis`, orchestrating all LLM adapters, tools, sessions, MCP, schedules, and dynamic plugins in one process.

### 🛡️ Honest Security & Privacy Boundaries

1. **Local data and Windows DPAPI credential encryption**: Sessions (`~/.qianji/sessions`) and FTS5 indices (`~/.qianji/index.sqlite`) stay strictly on disk; API keys (`secrets.dat`) and MCP secrets (`mcp-secrets.dat`) are encrypted via Windows `CryptProtectData` bound to the current OS user ([ADR 0013](docs/adr/0013-desktop-settings-and-secrets.md)).
2. **4 Permission Tiers + Lightweight Sandbox**: `read-only`, `ask`, `workspace-write`, and `full-access` apply identically to `bash` and `powershell`, blocking `git push --force` by default. Non-`full-access` modes enable a lightweight Windows Job Object sandbox, and Settings exports `.wsb` (Windows Sandbox) or `.devcontainer` configs when OS-level virtualization is needed.
3. **Explicit Plugin Trust Model ([ADR 0017](docs/adr/0017-plugin-trust-model.md))**: Enabled plugins run in-process with full user trust (no worker sandbox and no `permissions` manifest allowlist). Project plugins, configs, and project memory never load until you explicitly trust the workspace in `trusted-workspaces.json`, and revoking trust disposes the workspace fiber immediately.
4. **Computer Use & Scheduled Task Guardrails**. Windows control uses UI Automation in a selected window by default. Unsupported actions stop. System mouse and keyboard input requires an explicit opt-in and a separate screen control session. Scheduled tasks run only while your machine and Qianji are running, auto-deny confirmation prompts, and prohibit `full-access`.

Report security vulnerabilities privately via [SECURITY.md](SECURITY.md).

<details>
<summary><b>📦 Expand: Monorepo module guide</b></summary>

<br/>

Organized as an npm workspace (`packages/*`) with strict import boundaries enforced by ESLint and guardrail tests ([ADR 0005](docs/adr/0005-repository-layout.md)):

| Package | Role | Description |
| :--- | :--- | :--- |
| `packages/protocol` & `packages/rpc` | Shared Contract | JSON-RPC 2.0 wire types, method schemas, `AppSettings` contract, redaction, and Host RPC bus |
| `packages/kernel` | Microkernel | Cordis dependency extraction, deterministic Kahn topological sort, fiber readiness, and workspace scopes |
| `packages/host` | Engine Entry | WebServer, PluginManager, client TSX bundler, DPAPI secret store, crash forensics, and `qianji_inspect`/`plugin_manager` |
| `packages/agent` & `packages/agent-loop` | Agent Core | Agent contracts (incl. `agent/before-stop`), streaming deltas, sliding compaction, and deterministic loop |
| `packages/llm`, `llm-openai-compat`, `llm-openai-responses`, `llm-anthropic`, `llm-gemini` | Model Layer | Unified streaming LLM interface, credential refs, and native adapters for all 4 protocols |
| `packages/pricing` | Observability | Offline model pricing catalog and per-turn / cumulative USD cost estimation |
| `packages/session`, `session-jsonl`, `session-search-fts` | Storage & Search | Event-sourced session state, branch/rewind summary derivation, JSONL backend, and SQLite FTS5 search |
| `packages/tools`, `tool-fs`, `tool-bash`, `tool-guards`, `tool-output` | Tooling & Guards | Three-stage pipeline + `activate_tools`, Hashline/`rg`/`diagnostics`, Bash/PowerShell & `bg_process`, timeout/repeat guards, 50K spill |
| `packages/permissions` & `packages/checkpoints` | Safety & Rewind | Ordered allow/confirm/block rules, permission modes, and non-invasive Git snapshot create/restore |
| `packages/system-prompt` & `packages/prompt-context` | Context Builder | Ordered prompt sections, `AGENTS.md`/`CLAUDE.md` discovery, and `SKILL.md` lifecycle management |
| `packages/plan`, `memory`, `hooks`, `commands`, `ui` | Capabilities | Step plans, progressive indexed Memory 2.0, lifecycle shell hooks, slash commands, and multi-transport UI bus |
| `packages/subagents`, `mcp`, `browser`, `computer`, `schedule`, `intelligent-ui` | Extensions | Worktree subagents, STDIO/HTTP MCP host, CDP browser, Windows computer use, scheduler, and generative UI |
| `packages/testkit` | Test Utilities | Deterministic scripted LLM providers (`ScriptedProvider`) and golden JSONL test helpers |
| `plugins/*` | Plugin examples | `question`, `permission`, `code-review`, `diagram-viewer`, `goal-tracker`, `message-actions`, `observability`, `quick-prompts`, `session-usage`, `side-chat`, `smart-rewind`, `web-preview` |
| `src/` (incl. `src/sdk/`) & `src-tauri/` | Desktop Client | React 19 + Zustand workbench, `@qianji/client` SDK (`src/sdk/`), and Tauri 2 Rust native shell |

</details>

---

## 📚 Documentation

| Document | Overview |
| :--- | :--- |
| **[System Design Document (`docs/SYSTEM_DESIGN.md`)](docs/SYSTEM_DESIGN.md)** | Full three-plane architecture, sequence diagrams, microkernel hooks, state stores, and storage layout |
| **[Architecture Decision Records (`docs/adr/README.md`)](docs/adr/README.md)** | Design decisions and trade-offs in Qianji |
| **[Engineering & Agent Guidelines (`AGENTS.md`)](AGENTS.md)** | Module boundaries, CSS `@layer` & component budgets, closed-loop plugin workflow, and `AppSettings` checklist |
| **[Plugin Development Guide (`skills/qianji-plugin-development/SKILL.md`)](skills/qianji-plugin-development/SKILL.md)** | Client slots, `@qianji/client` SDK, `--qj-*` semantic tokens, and scaffold templates |
| **[Local Capabilities Boundary (`docs/LOCAL_CAPABILITIES.md`)](docs/LOCAL_CAPABILITIES.md)** | Local capability baseline, ongoing roadmap, and explicit non-goals |
| **[Remote Execution Node (`docs/EXECUTION_NODE.md`)](docs/EXECUTION_NODE.md)** | Run the `gateway` command on another machine to serve Bot Mode's remote desktop (in Chinese) |
| **[Appearance Extensions](docs/appearance-extensions.md) · [Codex UI Reference](docs/CODEX_UI_REFERENCE.md)** | Custom theme/avatar/spritesheet pet formats and visual restraint & interaction design references |
| **[Dependency Security](docs/DEPENDENCY_SECURITY.md) · [Releasing](docs/RELEASING.md) · [Contributing](CONTRIBUTING.md)** | RustSec/npm audit baseline, release & signing checklist, and contribution workflow |

> [!NOTE]
> - **Automatic Upgrade Migration**: Formerly named *Pi Desktop* before v0.3. Existing `~/.pid` data and `%APPDATA%/pid-desktop` settings migrate automatically to `~/.qianji` and `%APPDATA%/qianji` on first launch.
> - **Independent Open-Source Project**: Qianji is not affiliated with or endorsed by OpenAI, Anthropic, Google, DeepSeek, or MuseAI. References to Codex, Claude Artifacts, Grok, DSH, or MuseAI describe architecture and interaction patterns only.

---

<div align="center">

Licensed under the [Apache License 2.0](LICENSE) · Third-party notices in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

Give Qianji a ⭐ **Star** to follow future updates.

</div>
