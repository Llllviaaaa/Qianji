# UI Placement Guide & Chrome Restraint Rules

Qianji exposes **46 typed core slots** (`ctx.slots`) and **22 contribution APIs** (`ctx.contributions`), so any plugin *can* mount almost anywhere. Because of that flexibility, careless slot selection quickly litters the desktop chrome with redundant buttons, bars, and cards.

Follow these placement rules for every UI plugin unless the user explicitly asks for a different location.

---

## 1. Core Principle: One Primary Surface, Zero Uninvited Chrome

1. **Pick ONE primary surface per plugin.** Do not register the same feature across topbar + sidebar + status bar + composer simultaneously.
2. **Use silent discovery first.** Right Workbench extension tabs (`workbench.panes` / `registerRightWorkbenchTab`) are **automatically listed** in both:
   - the Right Workbench **header pane switcher**, and
   - the Right Workbench Inspector's **扩展视图 (Extensions)** section.
   You do **not** need a topbar button to make your panel discoverable.
3. **Prefer contextual / on-demand triggers over permanent chrome.** Pair a panel with a quiet `menubar.tools` menu item, a `/slash` command, a context menu (`file.context`, `thread.more`, `sidebar.thread`), a `keybindings` shortcut, or an inline `conversation.toolCall` / `conversation.turnFooter` card (modeled after Qianji's built-in `swarm` plugin).
4. **Never unhide global bars casually.** Qianji keeps `shell.statusbar` completely hidden when empty and hides `shell.topbar` on the Home screen when no actions force it open. One casual `registerStatusBarItem` or `registerTopbarAction` degrades the layout for every session.

---

## 2. Scenario → Exact Slot Decision Matrix

| What You Are Building | Primary Slot / API | Optional Secondary Trigger | Avoid |
| :--- | :--- | :--- | :--- |
| **Session-scoped tool panel** (SQLite browser, trace viewer, Git graph, search, diagram canvas, multi-agent board) | `workbench.panes` or `registerRightWorkbenchTab` | `menubar.tools` item, `/slash` interceptor, or `conversation.toolCall` jump link | `topbarActions`, `workbench.topbarControls`, `hub.pages`, `leftSidebar` |
| **Lightweight session status / telemetry / summary** (environment card, active skills/MCP, checklist, quota) | `workbench.inspector.sections` (default) or `conversation.turnFooter` (per-turn) | `composerStatus` *(only for tiny 1-line inline pill beside model picker)* | `status.bar` / `shell.statusbar`, `leftSidebar`, `topbarActions` |
| **Streaming output / terminal-adjacent drawer** (build logs, test runner, problems list, port/process manager) | `workbench.bottom.tabs` or `registerBottomPanelTab` | `menubar.tools` item or `keybindings` | `topbarActions`, `overlays` |
| **Cross-session full-screen Hub** (plugin marketplace, memory library, global task board, Mini-App gallery) | `hub.pages` or `registerPage` *(auto-adds 1 `sidebar.nav` item; >3 plugin pages collapse into "更多扩展")* | `menubar.tools` or `keybindings` | Using `hub.pages` for session-only helpers |
| **Rich rendering for a specific tool, file type, or code fence** | `conversation.toolCall` (`registerToolRenderer`), `workbench.fileViewer` (`registerFileViewer`), or `conversation.markdown.codeBlock` (`registerCodeBlockRenderer`) | None — zero persistent chrome | Permanent tabs, topbar buttons, sidebar widgets |
| **Action on a single message or file path** | `conversation.message.actions` (`registerMessageAction`) or `menus` (`file.context` / `thread.more` / `sidebar.thread`) | `keybindings` | Global topbar or composer toolbar buttons |
| **Starter workflow template on New Chat screen** | `home.quickActions` (`registerHomeQuickAction`) or `home.sections` | None | `sidebar.nav`, `topbarActions` |
| **Plugin configuration UI** | Simple options: `qianji.configSchema` only.<br>Rich config UI: `settings.pages` or `settings.sections` | None (host links directly from Settings → Plugins) | Registering both `configSchema` inline button and a duplicate page, or putting settings buttons in topbar |
| **Transient approval / modal dialog** | `conversation.approvalDialog` (for tool/extension requests) or `shell.modals` (render `null` until triggered) | `menubar.tools` / `settings.sections` button | Always-visible `overlays` |
| **Bot Mode Connector UI** | `qianji.connectors` manifest + `bot.connector.sections` (keyed by `connectorId`) | None | Agent-side topbar/sidebar slots |
| **Floating pet / ambient companion** | `shell.overlays` / `registerOverlay` (`pointer-events: none` wrapper, `<= 160px` interactive target) | `configSchema` toggle to hide | Blocking modals or full-screen hit targets |

---

## 3. High-Noise Slots (Do Not Touch Unless Explicitly Requested)

Treat the following slots as **opt-in by explicit user request only**:

1. **`topbarActions` (`registerTopbarAction`) & `workbench.topbarControls`**
   - *Why*: `topbarActions` forces `CoreShellTopbar` to render even on the clean New Task Home view; `workbench.topbarControls` is reserved for primary workbench toggles (`files`, `terminal`, `review`, `preview`, `side-chat`, `inspector`).
   - *Use instead*: `workbench.panes` / `registerRightWorkbenchTab` + `menubar.tools`.
2. **`status.bar` (`registerStatusBarItem`) & `shell.statusbar`**
   - *Why*: The bottom status bar is hidden by default until at least one plugin registers into it; a single casual widget consumes vertical viewport across every screen.
   - *Use instead*: `workbench.inspector.sections` or compact `composer.status`.
3. **`leftSidebar` (`registerLeftSidebar`) & `sidebar.sections`**
   - *Why*: Steals vertical space from the workspace & thread list permanently.
   - *Use instead*: `workbench.inspector.sections`.
4. **`sidebar.nav` & `hub.pages` (`registerPage`)**
   - *Why*: Top-level left navigation is scarce (only 3 plugin entries show before collapsing into "更多扩展").
   - *Use instead*: Reserve for genuine cross-session full-screen workspaces; put session-bound tools in `workbench.panes`.
5. **`composerToolbar` (`registerComposerToolbar`) & `composer.toolbar`**
   - *Why*: Crowds the primary message input bar on every turn.
   - *Use instead*: Slash commands (`/cmd`), `composer.banners` (conditional only when active), or `workbench.inspector.sections`.
6. **`overlays` (`registerOverlay`) & `shell.overlays`**
   - *Why*: Floats over the entire window and risks obstructing scrollbars/buttons.
   - *Use instead*: `shell.modals` for on-demand dialogs; reserve `shell.overlays` for explicit desktop pets or user-requested floating HUDs.

---

## 4. Source Directory & `qianji.targets` Discipline

Avoid scattering plugin files across unrelated folders or leaking UI between Agent and Bot modes:

- **Declare `qianji.targets` explicitly in `package.json`**:
  - Agent coding workbench plugins: `"targets": ["agent"]`
  - Bot companion / Connector plugins: `"targets": ["bot"]`
  - Shared plugins genuinely tested in both surfaces: `"targets": ["agent", "bot"]`
- **Choose the right source folder before running `scaffold`**:
  - **Workspace-specific plugin** (only for the current project): pass `dir: ".qianji/plugins/<kebab-id>"` so it lives cleanly inside `.qianji/plugins/` instead of polluting the project root (`<workspace>/plugins/`).
  - **Personal / reusable global plugin** (used across all workspaces): develop in a dedicated local plugin folder (or `~/.qianji/plugins/<kebab-id>`), then `install_local(dir, link: true, watch: true)`.

---

## 5. Pre-Install Restraint Checklist

Before running `plugin_manager(action: "install_local")`, verify:
- [ ] Does this plugin register **at most 1 primary UI surface**?
- [ ] If it adds a Right Workbench tab, did I **avoid** also adding a `topbarActions` / `workbench.topbarControls` button?
- [ ] Did I avoid `status.bar`, `leftSidebar`, `composerToolbar`, and `overlays` unless the user explicitly asked for them?
- [ ] Is `qianji.targets` explicitly set (`["agent"]` / `["bot"]` / `["agent", "bot"]`)?
- [ ] Are plugin source files placed inside `.qianji/plugins/<id>` (workspace) or a clean dedicated directory (global), not scattered in the repo root?
