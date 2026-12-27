# Changelog

Notable user-facing changes are documented in this file.

## 0.7.0

- Start with an editable example or select a file to summarize. Opening model setup keeps your draft. You choose when to send.
- Model settings separate saved changes from connection checks and identify unavailable model IDs. A service without a key can be the default. Changing to another server asks for a new key or an explicit choice to use it without one.
- Return to the most recent task in your project without sending it again. Search by project and title together and use the keyboard to open a match. Similar project names show a distinguishing path.
- New chats in different projects keep separate text and attachments. The current window can recover text after a reload. Reattach files before sending.
- See which lines an undo would remove, restore or leave alone. A failed check clears outdated selections. If the result of a write is unknown, refresh the preview before taking another action.
- The conversation error card points to the right model settings and hides the upstream authentication response. Errors explain how to resolve rate limits and connection problems.

## 0.6.3

- Review what goes back to your Bot. Write a result or return without sending. A failed handoff keeps its draft for retry, and a lost receipt no longer duplicates the same reply. Side chats receive their own results.
- Local spaces identify their Markdown documents. Adding a note writes the full note to the document and preserves edits made in other applications.
- A running task can be rescheduled without its old run cancelling the new appointment. Running an overdue one-time task manually consumes that occurrence. Startup recovers interrupted runs even after an incomplete history write.
- A new workspace offers a shortcut to model setup when no provider is configured.
- If a send may already have reached its destination, check the sending history before starting another delivery. Expired approvals cannot authorize a local action.
- Interrupted read-only recovery keeps the original task and unresolved tool calls. Switching to the plugin market no longer moves the update button as the previous tab's notice exits.
- Updated npm dependencies including mailparser, es-toolkit and semver.

## 0.6.2

- The Bot's avatar can be recoloured again: 设置 › 分身 › 虚拟形象 has the 配色 row back, with the eight colour pairs, and each of the twelve characters can wear any of them. A character starts in its own colours, and a Bot you recoloured keeps its colours when you pick another character. An avatar an earlier version stored as a shape and a colour (such as `kite-sun`) gets its colour back.
- The avatar's edges are smooth: the animations are drawn at 2.5 times their former size, sharper than the stage needs on a 175% screen, with every outline and colour border smoothed, instead of the rough edge the GIFs showed on a scaled screen. The installer grows by about 105 MB.

## 0.6.1

- The Bot's avatar is now 半拍 · Halfbeat: twelve hand-drawn animated characters (彗星 and eleven others), each with its own look for idling, thinking, working, waiting for you, a finished task, an error and more. Reading or browsing, being poked and your typing each get their own animation. Pick one in 设置 › 分身 › 虚拟形象; an uploaded picture still works. Bots keep their look: an earlier colour becomes the character drawn in it, so Bots told apart by colour stay apart. New Bots start as the comet. With reduced motion, a still frame stands in.
- The app icon, the favicon and the mark in the title bar are the comet.
- After switching to another Bot, the stage no longer shows the previous Bot's 任务刚刚完成, and that notice always clears after 8 seconds, even if Settings was opened meanwhile.

## 0.6.0

- You can have several Bots. Each has its own name, avatar, persona, memory, model, chats, goals, scheduled tasks, approvals and folder, and they can work at the same time; connector accounts, plugins and the computer are shared. The sidebar lists them all, as Orca does: each Bot's row shows its latest words and whether it is running or waiting for your approval, with its 主聊天 and its recent chats beneath it. Opening another Bot's chat switches to that Bot. + makes a Bot, blank or from a template, and the new Bot speaks first: it opens its main chat itself and does its first task (a template's, shown in the form, such as asking which repository to review), or introduces itself and asks what to take on; on hover, a Bot's row offers 新建会话 and the ⋯ menu that edits, archives or deletes it. Each Bot folds on its own, as in Orca: the arrow under its row hides or shows its chats, and stays on a folded Bot; the button by the Bots heading, or `Ctrl+J`, folds or opens them all. Folds are kept across restarts. The new-Bot form gives the persona a box of several lines and saves with `Ctrl+Enter`. In a narrow Bot chat, a message's actions drop below it instead of squeezing the reply to a few characters a line. Your current Bot stays as it is and is the first in the list. Heartbeat (主动巡检) stays with that first Bot.
- In a narrow window the Bot's right panel steps aside so the chat keeps its width, and comes back when the window widens. Opened while narrow, it lays over the chat and closes when you click the chat.
- When a Bot cannot be created, archived, deleted or edited, the message now says why (for example 最多可以有 50 个 Bot) instead of asking you to check the connection. If roster.json cannot be read, the sidebar says so instead of quietly showing only the first Bot.
- Group chats: put two or more Bots in one room under 群组 in the sidebar (+ makes one, named after its Bots unless you name it). Each group has a 回复 setting: one Bot (the first one picked, by default), all of them, or 仅在被提及时. A message that names Bots with `@名称`, or `@所有人`, goes to them instead; typing `@` offers the members' names. Bots answer one after another, and a reply shows as it is written. Each reads what was said since it last spoke, and one can call on another with `@`. After 6 such calls without you, the group pauses until you reply. 停止 ends the answer under way. Each Bot answers with its own persona, tools and approvals, in a chat the group keeps for it out of its chat list. Removing the Bot that answers by default switches the group to 仅在被提及时. A Bot that has missed many messages reads the latest 30. Deleting a group, or removing a Bot from it, deletes that Bot's chat for the group. A group with replies you have not read shows a dot in the sidebar. Search (`Ctrl+K`) finds groups by name and by what was said in them, and opens the group at the message found; the chats a group keeps for its Bots stay out of the results. If the Bot a group replies with is archived, the group says no one will answer and how to call on another member; archived members are marked in the group and left out of the @ list. Hover a group message to see when it was said. A Bot's reply that failed or came back empty has 重试 under it: the Bot reads again what it was answering and its new reply takes the failed one's place. What you type in a group stays with that group when you switch away, and you can send while a Bot is answering; that Bot answers it next. 停止 ends the chain: a reply cut short is marked and can be retried, and the Bots it named are not called. A Bot's reply, in one of its chats or in a group, shows a desktop notification when the window is in the background; clicking it opens that chat, switching Bots if needed, and the taskbar button flashes. Each Bot's menu (回复时通知) and each group's bell turn them off. Desktop notifications had never shown in the desktop app at all: the WebView granted no notification permission, so task-done and approval notifications were silent too. The shell now grants it, and also resets a "denied" WebView2 had already stored for the app's own page, which it would otherwise never ask about again; plugins get `navigationService.notifyDesktop`. Images go with group messages: paste, drop or pick up to 4 (PNG, JPEG, GIF or WebP, 5 MB each). The Bot that answers sees the newest ones it has not seen, and the text says how many were sent, so a model that cannot read images still knows. Click an image to open it over the chat. Images are kept beside groups.json and deleted with their group. Only a Bot whose model is listed as reading images (or that runs on the Anthropic API) is sent them; any other is told an image was sent and asked to have it described, because an image its provider refuses would stay in that Bot's group chat and fail every turn after it.
- Bots can ask each other and hand work over. A Bot knows the others and what each is for; it can ask one a question and wait for the answer, or hand it a whole task and carry on, and when that Bot is done its result comes back to the chat that asked, where the first Bot reports to you. The other Bot works in a chat of its own, listed under it with a ⇆ mark and titled 来自 or 转自 the Bot that asked, so you can read both sides. While it waits for an answer the chat shows 正在询问 and that Bot, and the reply that asked shows 已询问 or 已交给 that Bot; click either to open its chat. In a group chat a Bot can ask another but not hand work over, since the result could not come back to the group; it calls on a member with @ instead. A chat that is itself a request can pass work on once more, no further. If Qianji quits before a hand-off is done, after the restart the first Bot gets what the other one left, marked as possibly unfinished.
- Channels and channel groups are gone: a Bot's other chats are all sessions under it, and your channels stay as sessions with their history. Channel colours, groups and 频道说明 (instructions added to one channel's prompt) are dropped; put lasting instructions in the Bot's persona instead. 显示全部 under a Bot lists every chat, archived ones last, where they can be restored.
- Sidebar search also finds text inside conversations and marks the match. ↑ and ↓ move through the results and Enter opens one; when nothing matches, 搜索已归档会话 searches the archive instead. Deleting a conversation asks first, and archiving a project's chats says how many; while you search, it archives only the matches.
- The composer sends a message once, even if you press Enter again or switch conversations meanwhile. It waits for pasted images before sending, and does not send while an `@` file lookup or an input-method composition is unfinished. The home composer shows its send and newline keys.
- The project picker on the home page can be searched and used from the keyboard, and shows each project's full path. Quick prompts add their text after your draft once instead of replacing it; only the ones marked 直接发送 send right away.
- 定时任务 can be searched and filtered by state, 复制为新任务 makes a copy that stays off until you turn it on, and 运行记录 can show only failed, timed-out or interrupted runs (只看异常).
- In long conversations the turn navigator (`Alt+↑` / `Alt+↓`) can filter the questions, scrolling up during a reply stops following it until you press 最新回复, and expanding a collapsed prompt keeps its beginning in view.
- The terminal, Settings pages, 扩展插件 and 定时任务 load when first opened, so the home page starts with less code.
- The Bot has a new look: a comet that follows what it is doing. It idles with a slow float and an occasional blink, works with a breathing flame, nods when it waits for your answer, shows a smile when a task finishes and looks troubled when the main chat fails. It is in the sidebar and on the Bot stage; hover it for its state. 设置 › 分身 › 虚拟形象 offers four forms (彗星, 飞鳐, 水母, 爆星) in eight colour pairs, and an uploaded picture. Only the comet changes its shape with the state; the other forms keep their outline and show the state in their eyes. The three earlier characters become the nearest colours. The Live2D characters, the 角色与任务工坊, head tracking and `.zip` model import are gone, and 13 MB of bundled character files are removed.
- Chinese headings and labels render at their intended weight: Noto Sans SC is now bundled with the app instead of relying on the system copy, which only had Regular and Bold. The home heading is smaller, and Settings pages share one column width with the description right under the title.
- 分身 and Agent now share one window. The `Agent / Bot` switch at the top is gone: the Bot sits in a 分身 section of the sidebar with its channels under it, opening it (or a channel) puts the Bot on the stage, and opening a session brings Agent back. 动态, 点子, 目标, 资源库 and Bot settings are in the ⋯ menu on the Bot's row.
- A narrow icon rail on the far left holds 会话, 扩展插件, 定时任务, 更多 and 设置. Pages take the full width; 会话 returns to the list, and folds it when you are already there. The 更多 menu lists every entry once, with a pin on each row that adds it to the rail or takes it off.
- The sidebar now follows DeepSeek Harness: 新会话 on top, then one list of rows that scrolls away with the session list, instead of folding plugin pages into "更多扩展". Unpin any row but 扩展插件 on hover; unpinned rows wait in the new 更多 menu, next to 浏览更多插件 and 创建你的插件.
- The bundled workbench pages (报错定位, 深度审查, 会话导入, 任务恢复, 开发工作流, 方案对比) no longer appear in the sidebar. Open them with `/debug-trace`, `/deep-review`, `/import-session`, `/recover`, `/workflow` and `/compare-fork`.
- 扩展插件 lists what you installed and the configurable core capabilities; the other bundled plugins sit in a folded 内置插件 list, still searchable and switchable.
- Full pages (扩展插件, 定时任务) now take the whole work area: the file panel and terminal step aside (a running terminal keeps running) and the page opens with one header, the title top-left and its actions at the right. 定时任务 uses the same name on the rail and as the page title, and its header button matches the one in the empty state. Settings keeps the rail beside it, marks 设置 as the current page, and any rail entry leaves it; 会话 goes back to the conversation.
- The accent colour is now monochrome, as in Orca: toggles, the active tab's underline and primary buttons are near-black in the light theme and near-white in the dark one, with the label colour following. Links and status colours stay blue and green.
- The text menus 文件, 编辑, 视图, 帮助 and 工具 are now one ⋯ menu at the left of the title bar; each entry opens its items beside the list, level with it. Every item and shortcut is where it was.
- The top of the sidebar is now one search field (`Ctrl K` focuses it), with the bell beside it. The filter stays in the field until you clear it: Escape, the × in the field or 清除筛选. The 千机 mark moved to the title bar.
- The Bot's composer has the Agent's permission and model pickers. Permission changes apply to the open chat; the model picker moved here from the page header.
- 动态, 点子, 目标 and 资源库 use the same 48px header as the plugin and scheduled-task pages: title at the left, actions at the right, and the button that opens a chat beside the page among them instead of floating over its corner. 资源库 lists 空间, 文档, 图片, 视频, 播客 and 系统文件 as tabs in that header, in place of the nested sidebar.
- The Bot's settings are part of Settings now. The separate Bot settings window, with its own sidebar and its 弹窗视图/页面视图 switch, is gone: its sections are listed in Settings under 分身 (基本设置, 功能中心, 虚拟形象, 连接器, 消息渠道, 电脑, 浏览器, 权限, 数据控制), folded until you open it or land on one of them. The Bot's models and keys are set in 模型 and its plugins in 插件 (under 在分身中使用), so the Bot's own 服务商与密钥, 双端共享 and 安全存储 pages are gone. The Bot's gear, `Ctrl+,` in the Bot and every link to a Bot setting open the section there; opening a live view or an inbox from a section steps out to the Bot and a live view returns to the section when closed. Plugins can name their own Settings section with `meta.group`.
- Right-clicking a conversation in the sidebar or a file path (in a reply, a search result or the file tree) opens a system menu, as in other Windows apps, so it can reach past the window's edge. These menus show no icons. The ⋯ button on a conversation keeps the menu drawn in the window.

## 0.5.0

- Organize Bot conversations in channels and channel groups, with per-channel instructions.
- Use the new gallery appearance, pinned sidebar groups, and per-turn file activity summaries.
- Recover from legacy plugin UI dependency errors and improve skills editing and file undo on Windows path aliases.

## 0.4.2

- Browse [official plugins and themes](https://github.com/Llllviaaaa/Qianji-Plugins), preview screenshots, save favorites and check for plugin updates independently of desktop updates.
- Search by task in the marketplace or type `/find-plugin` in chat. Review the source and exact version before installing. Model ranking is optional.
- Convert spreadsheet data to Markdown, try the Porcelain and Night Harbor themes, or add a custom catalog. The bundled directory remains available offline.

## 0.4.1

- Browse 14 official plugins in the offline marketplace. Install Text Workshop and Quick Notes on demand in Agent mode.
- Check for signed Windows x64 updates in Help or Settings. Choose automatic downloads, notifications only or manual checks. Restart when ready and see the release notes after updating.
- Restore unsent drafts, preview file restores, keep the original canvas when opening examples, and recover from failed scheduled tasks.
- Read local ICS events and see conflicting meetings in Bot mode. Improve recurring schedules and reminder parsing.

## 0.4.0

- Bot Companion Mode & Swarm: added dual `Agent ⇄ Bot` mode with independent `BotCompanionHarness`, Live2D 4K companion stage, isolated WSL2/SSH virtual server & Live View takeover, Muse-grade Discovery (`动态` / `点子` / `目标` / `空间`) & right-sidebar execution trace, native in-Bot model/provider settings, first-class Host + Client plugin-contributed Connectors (`qianji.connectors`, `ctx.connectors`, `bot.connector.sections`), and multi-agent Swarm orchestration (`@qianji/swarm`).
- Frontend Microkernel (ADR 0023): extracted core UI into typed `@qianji/client-slots` (46 canonical core slots, managed `@qianji/client-store` seats, 17 `@qianji/client-primitives`, automatic abdication fallback, Emergency Safe Mode, and `@layer plugin-skin` global theming).
- Rebrand: renamed **Pi Desktop** to **Qianji (千机)**, moving runtime data and settings to `~/.qianji` and `%APPDATA%/qianji` (with automatic migration from `~/.pid` and `%APPDATA%/pid-desktop`).
- Fix: opening Qianji while it is already running (for example while it sits in the tray) started a second copy. It now brings the existing window to the front.
- Fix: 设置 › 调试 › 打开日志目录 failed with `Not allowed to open path`; it now opens `~/.qianji/logs`.
- Workbench & Sidebar: redesigned the Right Workbench into a hybrid split-tile layout (vertical/horizontal splits, pointer header drag-docking, adaptive Task & Context Inspector, inline Git diff comments, and dockable ConPTY terminal) alongside session tree hierarchy, sorting/pinning, and inline thread actions.
- Intelligent UI: added `render_ui`, `update_ui`, `/ui` (including `/ui clear`), dual `declarative` and isolated loopback `html` engines, and the Right Workbench Canvas pane.
- Dynamic Plugins & 10 Official Plugins: added the Unified Plugins Hub, `@qianji/client` SDK with 22 fault-isolated `<PluginSlot>` points, `@layer plugin-ui` + `@scope` CSS isolation, deferred HMR while agent runs are active, Agent closed-loop tools (`qianji_inspect` and `plugin_manager` with offline `plugin-types/`), and 10 bundled plugins (`code-review`, `diagram-viewer`, `goal-tracker`, `message-actions`, `observability`, `quick-prompts`, `session-usage`, `side-chat`, `smart-rewind`, `web-preview`).
- Agent Core & Tooling (ADRs 0017–0022): added Anthropic Claude 4.6+/5 adaptive thinking, multi-breakpoint prompt caching, and `/v1/models` context discovery; OpenAI-compat auto `reasoning_effort` and HTTP 400 fallbacks; proactive ratio-based sliding compaction and 50K-char tool output spilling (`@qianji/tool-output`); per-call tool timeout & repeat-call guards (`@qianji/tool-guards`) and `activate_tools` lazy loading; Windows `powershell` fallback; Hashline anchored edits, `ripgrep` search, and `diagnostics`; `delegate_task` Git Worktree isolation, opt-in verification shell, `roleModels`, and `outputSchema`; session-managed `bg_process`; `rewind` dead-end `branchSummary`; and progressive indexed Memory 2.0 (`inlineMaxChars`).

## 0.3.0

Tasks now run on Qianji's own Harness Host instead of the bundled Pi. See `docs/archive/RELEASE_0.3.0.md` for what moves where when upgrading from 0.2.x, and for the release checklist.

- Pi is no longer bundled. Sessions, model providers, keys, scheduled tasks and logs live under `~/.qianji` (migrated from `~/.pid` on upgrade); keys are encrypted with DPAPI in `~/.qianji/secrets.dat`. Pi's own folder is only read, never changed.
- On first launch, custom providers from Pi's `models.json`, API keys from Pi's `auth.json`, your skills, themes and pets, and the desktop's scheduled tasks move over once. Pi's past tasks can be imported from the offer on first launch or later from 设置 › 已归档 › 导入到 Harness.
- OAuth sign-ins (subscription logins) are not supported: add an API key, or a `$VARIABLE` reference, for those providers in 设置 › 模型与连接. The page no longer shows a sign-in option.
- Fix: a provider without a key had no way to enter one in 设置 › 模型与连接, and a saved key could not be replaced or removed there.
- 检查连接 asks the provider for its model list instead of sending a prompt, so it costs nothing.
- If the Harness Host crashes, the app restarts it and reconnects, catching up on what the tasks logged meanwhile; a turn the crash cut off is marked as interrupted. A banner shows while reconnecting, and offers to start the Host again after repeated crashes.
- Idle tasks leave memory after ten minutes and load again when opened.
- The Host and the desktop log to `~/.qianji/logs` (kept for a week, secrets redacted). 设置 › 调试 opens that folder and exports a diagnostics zip of the logs, versions and configuration for a bug report.
- The desktop no longer carries an HTTP client: `ureq`, `rustls`, `rusqlite`, `json5` and the vendored `webpki-roots` patch are gone from `src-tauri`.

## 0.2.29 - 2026-10-12

- Fix a model picked right after opening the app or starting a new task falling back to the default model once the first message was sent. The pick, and the thinking level, now stay with the task until its first message, including when sending moves the task to a worktree, quick chat or another project; a pick made while a saved session is still opening is applied to that session.
- Keep add-ons installed for the terminal `pi` out of desktop tasks. With 设置 → 高级 → 独立的 Pi 配置 turned on, Pi runs on PIDesktop's own config directory (`%APPDATA%/pid-desktop/pi-agent`) instead of `~/.pi/agent`, so the terminal's extensions, packages and skills are no longer loaded; they can add seconds to a task's first message and tens of kilobytes of tool definitions to every request. Turning it on for the first time copies your model providers, keys, trust decisions, themes and pets; from then on the two are maintained separately, and packages installed from the app stay in the app. Task history is unaffected. Off by default, and it applies to workspaces connected afterwards.
- Update the bundled Pi runtime from 0.84.0 to 1.1.0, which clears high-severity advisories in its `undici` and `brace-expansion` dependencies. Pi 1.x renamed the built-in Azure provider from `azure-openai-responses` to `azure`: an Azure sign-in saved under the old name needs `/login` again (custom providers using the `azure-openai-responses` API are unaffected). A provider saved without a model is no longer passed to Pi, which now rejects it.
- Commit and push without asking the agent. A Git button in the topbar reads 提交 while there are changes, then 推送 (with the number of commits ahead) or 发布分支 for a branch without an upstream; its menu shows the branch and how far it is ahead of or behind its remote. Review's 提交或推送 menu and the summary's 提交 row open the same dialog.
- The commit dialog commits what is staged when anything is; otherwise it lists every changed file to check or uncheck. Leave the message empty, or press 生成, and Pi drafts one from the diff in the repository's recent commit style (a one-shot prompt with no tools or session). On the default branch it offers to commit to a new branch instead, and 提交后推送 pushes right after. A failing hook shows its output in the dialog and leaves the index as it was.
- Pushing publishes a branch that has no upstream and never waits on a hidden terminal prompt; a push rejected because the remote moved says to pull first.
- The topbar's right side shows what changed instead of a second way into the sidebar. A `+N −M` count (or the number of changed files, for new files only) opens Review. The task-summary button is gone; the summary stays a sidebar tab and in 视图 → 任务摘要. The in-chat change count above the conversation moved up here.
- The open-in button names the editor it opens (the name is hidden when the sidebar is open or the window is narrow), is available on the new-task page, and opens the project with Ctrl+Shift+O or 文件 → 在 … 中打开. Ctrl+O still switches transcript density.
- The terminal button shows a dot while terminals keep running behind a hidden panel. The dot turns the accent color when a hidden terminal printed something (or exited) since you last looked, and the terminal tab that printed is marked the same way.
- The sidebar's focus button moved from the topbar into the sidebar's own tab strip, next to close.
- A side chat no longer shows up as an extra conversation after the app was closed abruptly (an installer upgrade, Task Manager, a crash). Side chats now keep their forked session outside Pi's session folder and remove it when they end; anything an earlier run left behind is cleared at startup.
- The plan no longer trails every later turn as a full card at the bottom of the chat. While a turn runs, its plan is one line above the composer (第 X/Y 步 and the current step) that expands upward; once the turn ends, the plan folds into that turn as a single row that expands in place.
- Rebuild the composer model picker: search, models grouped by provider, and a 思考等级 row that opens the reasoning levels. The level control is hidden for models that cannot reason, and a level chosen on the new-task page is applied once the task starts.
- Integrated terminals keep running when the terminal panel is hidden, the right sidebar switches tools, or you switch threads; only closing a tab ends its shell. The terminal now has one home, the bottom panel (Ctrl+J or Ctrl+`).
- Terminal tabs can use any installed shell (PowerShell, PowerShell 7, Command Prompt, Git Bash, WSL), search their output (Ctrl+F), copy and paste, open localhost links in the built-in browser, send the selection or recent output to the composer, and restart an exited shell with Enter. ANSI colors stay readable on light themes.
- Fix Ctrl+C doing nothing in the terminal when the app inherited "ignore Ctrl+C" from whatever launched it, CJK output garbled where it crossed a read boundary, the WSL shell setting starting PowerShell, and Git Bash resolving to WSL's bash.
- The right sidebar is a tab strip (摘要, 审查, 浏览器, 文件, 侧边聊天) instead of a launcher list, and every tool keeps its state when you switch.
- The task summary is a docked sidebar tab instead of a popover that closed on any click. Changes, the last turn and branch comparisons open in Review rather than in a second, read-only diff view.
- Review can stage, unstage or discard a single hunk, adds a 上一轮 scope that shows only what the latest agent turn changed (from Pi's turn checkpoints), and collects line comments so they are sent to Pi together.
- Review, the file tree and the file preview show CJK file names instead of Git's octal escapes, and their diffs load.
- Open in detects Zed, Sublime Text, Notepad++, Visual Studio and JetBrains IDEs alongside VS Code, Cursor, Windsurf and Antigravity, remembers the editor per project, opens files at a line, and opens the workspace in Windows Terminal, PowerShell, Command Prompt or Git Bash.
- Right-click a file path in chat, tool calls, Review, the file tree or the preview to preview it, open it in any detected editor at that line, reveal it in Explorer or copy its path; Ctrl+click opens it in the project's editor.
- The file preview shows line numbers and syntax highlighting and scrolls to the requested line.
- The built-in browser gains developer tools, a button that asks Pi to verify the page, reloading local pages after each agent turn, and an opt-in automatic verification after turns that changed files.

## 0.2.28 - 2026-09-23

- Run every filesystem, git, npm and HTTP command off the UI thread. 54 of 72 Tauri commands were synchronous, so a slow git repository, an unreachable model endpoint or an npm install could stall the window.
- Command failures now carry a kind (io, notFound, invalidInput, locked, git, network, process) instead of a bare string, so the interface can tell a retryable network problem from a rejected path.
- Type-check the bundled Pi extensions and the test suites, which previously shipped unchecked. This found a rewind checkpoint lookup calling a method Pi does not expose, a dropped error cause on MCP HTTP timeouts, and dead code left over from the move to the browser_* tools.
- Settings no longer shows a loading spinner forever when the archive or resource list fails to load.
- The file tree's refresh button now also reloads folders that are expanded, and reopening a panel shows its last contents immediately while refreshing.
- A diagram that appears more than once in a conversation is rendered once.
- Rebuild Settings → 模型 as a provider workspace: every Pi provider is listed with its connection status, subscriptions sign in through Pi's own login flow, API keys are saved to Pi's auth.json, and custom providers can fetch and pick models from their API, with context size and reasoning/image support filled in from Pi's model catalog or the model name.
- Move the default model and reasoning level onto the Models page, and let each model be shown or hidden in the composer model picker.
- Keep Settings responsive while usage statistics are calculated.
- Replace the bundled `computer` and `browser` tools with Grok-style `computer_*` and `browser_*` APIs, including observe/control sessions and inspect-ref page actions.

## 0.2.27 - 2026-09-04

- Refine chat messages, Markdown, code blocks, tables, and actions with a quieter DEEIX-inspired presentation across desktop layouts.
- Add validated rich-content panels for metrics, callouts, steps, comparisons, progress, bars, and curated links in interactive chats.
- Add provider model catalog discovery for supported APIs while preserving manually configured model metadata.

## 0.2.22 - 2026-08-26

- Rebuild the Windows distribution from the current Review workspace implementation and bundled Pi Runtime.

## 0.2.21 - 2026-08-26

- Rebuild Review as a Codex-style Git workspace with uncommitted, staged, unstaged, branch, and commit sources, persistent file navigation, diff controls, and working stage/unstage/revert actions.
- Add separate model review actions for uncommitted changes and base-branch comparisons, plus parsed inline `code-comment` findings that link review feedback to exact files and lines.

## 0.2.20 - 2026-08-26

- Rebuild side chat as a full Pi conversation with attachments, model and thinking controls, permission and work modes, tool output, and context usage.
- Keep temporary side chats alive while the right panel is hidden, support multiple side chats per task, and expose their real status in the task summary.
- Filter side-chat sessions out of normal task history and clean their recoverable session files when a side chat closes or the app exits.
- Add explicit starting, failed, and expired states while preserving parent-task context without changing the main conversation.

## 0.2.19 - 2026-08-26

- Keep side chat available when its parent session file has been moved or removed by opening an independent temporary conversation instead.
- Track and clean up every temporary side-chat session, including sessions that were not forked from a parent conversation.
- Align the MCP client handshake version with the desktop release version.

## 0.2.15 - 2026-08-25

- Count and display only real `delegate_task` child agents in the inspector, with per-task queued, running, completed, and failed states.
- Replace placeholder inspector rows with a real task summary for plans, outputs, background processes, sources, and workspace tool navigation.

## 0.2.14 - 2026-08-25

- Replace the application icon with a compact geometric Pi and terminal-cursor mark that remains legible at Windows taskbar sizes.

## 0.2.13 - 2026-08-24

- Bundle Pi 0.84.0 as a validated standalone runtime so core desktop workflows no longer require a global Node.js or Pi installation.
- Keep explicit Pi executable settings as an advanced override and publish bundled runtime license metadata.

## 0.2.12 - 2026-08-24

- Keep the model selector in the right-side action group, directly beside the send button.

## 0.2.11 - 2026-08-24

- Keep the model selector next to the task mode and permission controls while the send button remains right-aligned.

## 0.2.10 - 2026-08-24

- Keep long conversations responsive by isolating message subscriptions and rendering bounded history windows.
- Harden Pi process shutdown, scheduled runs, permission rules, secret redaction, and workspace file search.
- Fix local Markdown file links and split shared Pi RPC/tool routing into independently tested modules.
- Rebuild Windows installers in the project target directory so release artifacts cannot be confused with stale packages.

## 0.2.9 - 2026-08-23

- Prepare repository governance, CI, dependency review, and security documentation for a public release.
- Remove redistributed third-party UI reference images while preserving upstream source links.
- Add a restrictive Tauri content security policy for the main application WebView.
- Use a stable reverse-domain bundle identifier for future public releases.

## 0.2.8 - 2026-08-23

- Edit user messages in place before rewinding and resending the conversation.
- Keep the active sidebar and header session titles consistent.
- Add local agent plans, hooks, memory, subagents, managed follow-ups, checkpoints, and expanded MCP support.
