---
name: qianji-plugin-development
description: Develop, verify, and hot-reload Qianji Desktop plugins (Host tools/RPC, `agent-loop` overrides, typed `ctx.slots` UI extensions and core overrides, `*.global.css` skins, themes, and pets). Use when extending Qianji or overriding core UI/agent behavior.
---

# Qianji Plugin Development

Dual-plane `@deepseek-ai/cordis` microkernel + companion skills:
- **Host (`index.ts`)**: tools, JSON-RPC, commands, prompts, HTTP routes, same-ID overrides (`agent-loop`).
- **Client (`client.tsx`)**: React 19 on typed `ctx.slots` (46 slots), 11 services, `@qianji/client-{slots,store,primitives}`, `--qj-*` tokens.
- **Skills (`skills/<name>/SKILL.md`)**: read-only Agent Skills & `/skill:<name>`.

## 1. Routing & Placement Budget

> **Iron Rule — One Primary Surface, Zero Uninvited Chrome**: Pick **<= 1 primary UI surface** (+ zero-chrome triggers: `/slash`, menu items, shortcuts, tool/file renderers). Read [references/ui-placement-guide.md](references/ui-placement-guide.md) first.

| Goal | Primary Surface | Avoid |
| :--- | :--- | :--- |
| One-off chart/form | Call **`render_ui`** directly (no plugin). | Plugin |
| Session tool panel | `workbench.panes` *(auto-discovered; pair with `menubar.tools` or `/slash`)*. | `workbench.topbarControls`, `hub.pages` |
| Session status | `workbench.inspector.sections` or `conversation.turnFooter`. | `shell.statusbar`, `sidebar.sections` |
| Logs, tests, ports | `workbench.bottom.tabs`. | `workbench.topbarControls`, `shell.overlays` |
| Cross-session Hub | `hub.pages` *(cross-session & full-screen only)*. | Session helpers |
| Tool / file / fence | `conversation.toolCall`, `workbench.fileViewer`, `conversation.markdown.codeBlock`. | Permanent buttons |
| Settings | `configSchema` (simple) or `settings.pages` / `settings.sections`. | Topbar/sidebar |
| Bot Connector | `template: "connector"` (`qianji.{targets,connectors}`, `ctx.connectors.register()`, `bot.connector.sections`). | Agent chrome |
| Bot connector running in a child process | `template: "connector-process"` (`qianji.connectorProcess.version: 1`, one JS module per connector). See [lifecycle and limits](references/manifest-and-host.md). | In-process Cordis services or custom client code |
| Override / Skin / Loop | `core-override`, `global-skin` (`*.global.css`), or Host `id: "agent-loop"` (`provides: ["agents"]`). | Raw DOM/style |
| Theme / desktop pet | [references/appearance-and-pets.md](references/appearance-and-pets.md). | — |

**High-Noise Slots (ONLY if user explicitly asks)**: `workbench.topbarControls`, `shell.statusbar` (unhides global footer), `sidebar.sections`, `composer.toolbar`, `shell.overlays`.

## 2. 5-Step Workflow

1. **Inspect** (`readOnly`): `qianji_inspect` (`all | services | client_slots | slot_tree | frontend_services | slot_owners | primitives | shared_modules | theme_tokens | rpc_methods | plugins`) & `activate_tools(["plugin_dev"])`. Never guess APIs, slots, or tokens.
2. **Scaffold** with `qianji.targets` (`["agent"]` / `["bot"]` / `["agent", "bot"]`). Workspace plugins go in `.qianji/plugins/<id>`. Run `plugin_manager(action: "scaffold", id, template: "tool-only" | "ui-slot-widget" | "fullstack-panel" | "connector" | "connector-process" | "core-override" | "global-skin", dir?)`.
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
- **`ctx.slots`, Services & Primitives**: [references/client-slots-and-sdk.md](references/client-slots-and-sdk.md)
- **CSS `@layer` / `@scope`, Skins & `--qj-*` Tokens**: [references/styling-and-tokens.md](references/styling-and-tokens.md)
- **Themes & Desktop Pets**: [references/appearance-and-pets.md](references/appearance-and-pets.md)
- **Templates**: [tool-only](templates/tool-only/package.json) · [ui-slot-widget](templates/ui-slot-widget/client.tsx) · [fullstack-panel](templates/fullstack-panel/index.ts)
