---
name: qianji-plugin-development
description: Develop, verify, and hot-reload Qianji Desktop plugins (Host tools/RPC, `agent-loop` overrides, typed `ctx.slots` core UI overrides, `ctx.contributions` extensions, `*.global.css` skins, themes, and pets). Use when extending Qianji or overriding core UI/agent behavior.
---

# Qianji Plugin Development

Dual-plane `@deepseek-ai/cordis` microkernel + companion skills:
- **Host (`index.ts`)**: tools, JSON-RPC, commands, prompts, HTTP routes, same-ID overrides (`agent-loop`).
- **Client (`client.tsx`)**: React 19 on typed `ctx.slots` (46 slots) & `ctx.contributions` (22 APIs), 11 services, `@qianji/client-{slots,store,primitives}`, `--qj-*` tokens.
- **Skills (`skills/<name>/SKILL.md`)**: read-only Agent Skills & `/skill:<name>`.

## 1. Routing & Placement Budget

> **Iron Rule — One Primary Surface, Zero Uninvited Chrome**: Pick **<= 1 primary UI surface** (+ zero-chrome triggers: `/slash`, `menus`, `keybindings`, tool/file renderers). Read [references/ui-placement-guide.md](references/ui-placement-guide.md) first.

| Goal | Primary Surface | Avoid |
| :--- | :--- | :--- |
| One-off chart/form | Call **`render_ui`** directly (no plugin). | Plugin |
| Session tool panel | `workbench.panes` / `registerRightWorkbenchTab` *(auto-discovered; pair with `menubar.tools` or `/slash`)*. | `topbarActions`, `hub.pages` |
| Session status | `workbench.inspector.sections` or `conversation.turnFooter`. | `status.bar`, `leftSidebar` |
| Logs, tests, ports | `workbench.bottom.tabs` / `registerBottomPanelTab`. | `topbarActions`, `overlays` |
| Cross-session Hub | `hub.pages` / `registerPage` *(cross-session & full-screen only)*. | Session helpers |
| Tool / file / fence | `conversation.toolCall`, `workbench.fileViewer`, `conversation.markdown.codeBlock`. | Permanent buttons |
| Settings | `configSchema` (simple) or `settings.pages` / `settings.sections`. | Topbar/sidebar |
| Bot Connector | `template: "connector"` (`qianji.{targets,connectors}`, `ctx.connectors.register()`, `bot.connector.sections`). | Agent chrome |
| Override / Skin / Loop | `core-override`, `global-skin` (`*.global.css`), or Host `id: "agent-loop"` (`provides: ["agents"]`). | Raw DOM/style |
| Theme / desktop pet | [references/appearance-and-pets.md](references/appearance-and-pets.md). | — |

**High-Noise Slots (ONLY if user explicitly asks)**: `topbarActions` / `workbench.topbarControls` (forces Home topbar), `status.bar` / `shell.statusbar` (unhides global footer), `leftSidebar` / `sidebar.sections`, `composerToolbar`, `overlays`.

## 2. 5-Step Workflow

1. **Inspect** (`readOnly`): `qianji_inspect` (`all | services | client_slots | slot_tree | frontend_services | slot_owners | primitives | shared_modules | theme_tokens | rpc_methods | plugins`) & `activate_tools(["plugin_dev"])`. Never guess APIs, slots, or tokens.
2. **Scaffold**: set `qianji.targets` (`["agent"]` / `["bot"]` / `["agent", "bot"]`); workspace plugins go in `.qianji/plugins/<id>`. Run `plugin_manager(action: "scaffold", id, template: "tool-only" | "ui-slot-widget" | "fullstack-panel" | "connector" | "core-override" | "global-skin", dir?)`.
3. **Verify** (`readOnly`): `plugin_manager(action: "verify", dir)` until `ok: true`.
4. **Install**: `plugin_manager(action: "install_local", dir, link: true, watch: true)`.
5. **Confirm**: `qianji_inspect(topic: "plugins", pluginId)` — `status === "active"`, no `error`/`clientError`.

## 3. Guardrails

- **Imports**: Shared externals (`react`, `react/jsx-runtime`, `react-dom`, `lucide-react`, `@deepseek-ai/cordis`, `@deepseek-ai/schemastery`, `@qianji/client*`, `@qianji/protocol`, `dsh-better-sidebar`) and relative files only. Never import `src/*` or raw stores.
- **CSS `@layer`**: `theme, base, plugin-ui, legacy, skin, components, plugin-skin, utilities`. Scoped: `ctx.styles.inject()` / `./style.css`; global skin: `injectGlobal()` / `*.global.css`.
- **Safety**: `slotOverrides > workspace > user > builtin > priority > order`; throwing overrides abdicate; Safe Mode (`Ctrl+Shift+Alt+R` / `--safe-mode` / `?safeMode=1`) pauses external plugins; `shell.overlays` enforces `pointer-events: none`; clean up via `ctx.effect()`.

## 4. Read Next

- **UI Placement & Directories**: [references/ui-placement-guide.md](references/ui-placement-guide.md)
- **Manifest, `targets` & Host APIs**: [references/manifest-and-host.md](references/manifest-and-host.md)
- **`ctx.slots`, Services, Primitives & `ctx.contributions`**: [references/client-slots-and-sdk.md](references/client-slots-and-sdk.md)
- **CSS `@layer` / `@scope`, Skins & `--qj-*` Tokens**: [references/styling-and-tokens.md](references/styling-and-tokens.md)
- **Themes & Desktop Pets**: [references/appearance-and-pets.md](references/appearance-and-pets.md)
- **Templates**: [tool-only](templates/tool-only/package.json) · [ui-slot-widget](templates/ui-slot-widget/client.tsx) · [fullstack-panel](templates/fullstack-panel/index.ts)
