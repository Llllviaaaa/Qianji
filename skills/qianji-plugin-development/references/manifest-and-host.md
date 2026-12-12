# Plugin Manifest (`package.json`) & Host Plane (`index.ts`)

## 1. `package.json` Manifest (`qianji` Field)

Every Qianji plugin directory has a `package.json` with a `qianji` field:

```json
{
  "name": "qianji-plugin-repo-insights",
  "version": "0.1.0",
  "description": "Summarize repository hotspots and expose a workbench tab",
  "qianji": {
    "id": "repo-insights",
    "name": "Repo Insights",
    "host": "./index.ts",
    "client": "./client.tsx",
    "inject": ["tools", "rpc", "commands"],
    "provides": [],
    "configSchema": {
      "type": "object",
      "properties": {
        "maxEntries": {
          "type": "integer",
          "title": "Max Entries",
          "description": "Maximum items returned per query",
          "default": 20,
          "minimum": 1,
          "maximum": 200
        },
        "format": {
          "type": "string",
          "title": "Output Format",
          "enum": ["compact", "detailed"],
          "default": "compact"
        },
        "includeHidden": {
          "type": "boolean",
          "title": "Include Dotfiles",
          "default": false
        }
      }
    }
  }
}
```

### Key Manifest Fields
- `qianji.id`: Unique kebab-case identifier (`^[a-z0-9][a-z0-9._-]{0,63}$`). Must not collide with reserved host transport gateways (`web-server`, `rpc-gateway`).
- `qianji.host`: Optional relative path to Host entry (`./index.ts` or `./index.js`). Omit for pure UI, theme, or skill-only plugins.
- `qianji.client`: Optional relative path to Client entry (`./client.tsx` or `./client.ts`). Omit for pure Host tool or skill-only plugins.
- `qianji.skills`: Optional relative directory of companion Agent Skills (containing `<skill-name>/SKILL.md`). Defaults to `"./skills"` automatically if a `skills/` subdirectory contains at least one `SKILL.md`. A plugin may provide `skills/` alongside `host`/`client`, or ship as a zero-code skill pack with neither `host` nor `client`.
- `qianji.inject`: Host Cordis services required before `apply(ctx, config)` activates (e.g. `["tools", "rpc", "connectors"]`).
- `qianji.targets`: Optional array declaring compatible runtime surfaces: `["agent"]` (Workbench only), `["bot"]` (Bot companion only), or `["agent", "bot"]` (dual-mode shared, with independent user `Agent` / `Bot` switches). Legacy external plugins omitting `targets` default to `Agent` active and `Bot` opt-in.
- `qianji.connectors`: Optional array of Connector cards (`{ id, name, tagline, description?, category?: "office" | "dev" | "automation", icon?, iconBg?, authMode?: "plugin" | "browser" | "mcp-oauth" | "mcp-direct", browserAuthUrl?, mcpUrl?, trustedReadOnly?, authLabel?, featured?, starterPrompts? }`) surfaced directly inside Bot Mode's **Connectors** directory, Composer `+` `@App` menu, Browser Isolation pane, and Permissions pane. Pair with `ctx.connectors.register({ id, icon?, authMode?, browserAuthUrl?, connect, disconnect, status, patrol })` in `index.ts` (or scaffold via `plugin_manager(action: "scaffold", template: "connector")`), and optionally mount custom interactive UI inside the Connector detail page from `client.tsx` via `ctx.slots.register("bot.connector.sections", { key: connectorId, component })`. Tools registered by a Connector plugin automatically inherit Bot's 4-tier policies and per-tool `allow` / `ask` / `deny` approval gating.
- `qianji.configSchema`: JSON Schema (`object` with `boolean`, `string`, `enum`, `number` / `integer` properties). Settings → Plugins (and Bot Connectors' plugin config modal) automatically renders a graphical configuration form from this schema and persists user values to `~/.qianji/plugins.json`.

### Companion Skills & Zero-Code Skill Packs

When an enabled (and, for workspace plugins, trusted) plugin provides `skills/<skill-name>/SKILL.md`, Host mounts those read-only skills into `@qianji/prompt-context` automatically and exposes `/skill:<skill-name>` in Settings → Extensions (`prompt-context`). Disabling, removing, or untrusting the plugin immediately unmounts its skills.

```text
team-playbook/
├── package.json
└── skills/
    └── deploy-check/
        └── SKILL.md
```

```json
{
  "name": "qianji-plugin-team-playbook",
  "version": "0.1.0",
  "qianji": {
    "id": "team-playbook",
    "name": "Team Playbook",
    "skills": "./skills"
  }
}
```

---

## 2. Host Plugin Structure (`index.ts`)

Host plugins run inside the Harness Host process and may import `@deepseek-ai/cordis`, `@qianji/tools`, `@qianji/protocol`, `@qianji/session`, `@qianji/commands`, `@qianji/system-prompt`, `@qianji/ui`, and Node built-ins (`node:fs`, `node:path`, `node:crypto`, etc.).

```ts
import type { Context } from "@deepseek-ai/cordis";
import { textOutput } from "@qianji/tools";

export interface RepoInsightsConfig {
  maxEntries?: number;
  format?: "compact" | "detailed";
  includeHidden?: boolean;
}

export const name = "repo-insights-host";
export const inject = ["tools", "rpc", "commands"];

export function apply(ctx: Context, config: RepoInsightsConfig = {}): void {
  // 1. Register an Agent Tool
  ctx.tools.register({
    name: "repo_insights_scan",
    description: "Read-only summary of workspace directory counts.",
    readOnly: true, // Safe read-only tool: executes in Plan/Ask/Agent without approval popup
    parameters: {
      type: "object",
      properties: {
        subpath: { type: "string", description: "Optional relative subdirectory" },
      },
    },
    async execute(args, env) {
      const limit = config.maxEntries ?? 20;
      return textOutput(
        JSON.stringify({ cwd: env.cwd, subpath: args.subpath ?? ".", limit }, null, 2),
      );
    },
  });

  // 2. Register a JSON-RPC method callable by Client UI via useHostRpcQuery / callHostRpc
  ctx.rpc.method("repo_insights.summary", async (params) => {
    const raw = (params ?? {}) as { cwd?: string };
    return {
      cwd: raw.cwd ?? "",
      format: config.format ?? "compact",
      timestamp: new Date().toISOString(),
    };
  });

  // 3. Register a Slash Command (/insights)
  ctx.commands.register({
    name: "insights",
    description: "Run a quick repository insights check",
    source: "extension",
    execute: () => ({
      prompt: "Call `repo_insights_scan` on the current workspace and summarize key findings.",
    }),
  });
}
```

### Host Best Practices
- **`readOnly: true` vs Side-Effect Tools**: Mark pure inspection/query tools `readOnly: true`. Leave file-mutating, network-mutating, or process-spawning tools `readOnly: false` (default) so Qianji's permission engine enforces `read-only` / `ask` / `workspace-write` policies.
- **`deferred: true` for Specialized Tool Suites**: If your plugin registers many niche tools, set `deferred: true, group: "<your-group>"` so they do not bloat default prompt tokens until activated via `activate_tools`.
- **Automatic Disposal**: `ctx.tools.register`, `ctx.rpc.method`, `ctx.commands.register`, `ctx.systemPrompt.section`, and `ctx.webServer.register` automatically clean up when your plugin reloads or disables. Wrap custom intervals or watchers with `ctx.effect(() => { const timer = setInterval(...); return () => clearInterval(timer); })`.

---

## 3. Session, Agent Streaming, Remote UI & Secret Store APIs

Host plugins are mounted on the live Cordis context (`@deepseek-ai/cordis`), so they can orchestrate sessions, stream live deltas, intercept tools, attach secondary IM/remote approval transports, and store secrets in DPAPI-encrypted `secrets.dat`:

```ts
import type { Context } from "@deepseek-ai/cordis";

export async function registerImBridge(ctx: Context, cwd: string): Promise<void> {
  // 1. Inspect available providers, models, and thinkingLevels
  for (const provider of ctx.llm.listProviders()) {
    const models = await ctx.llm.listModels(provider.id);
    void models.map((m) => ({ id: m.id, thinkingLevels: m.thinkingLevels }));
  }

  // 2. Create or switch session model/effort and queue a run
  const session = ctx.sessions.create({
    cwd,
    model: { provider: "deepseek", model: "deepseek-chat" },
    effort: "medium",
  });
  session.setModel({ provider: "deepseek", model: "deepseek-reasoner" });
  session.setEffort("high");

  const userEvent = ctx.agents.prompt(session, [{ type: "text", text: "Summarize status" }]);
  if (ctx.agents.status(session.id).running) {
    ctx.agents.steer(session, [{ type: "text", text: "Focus on test failures first" }]);
  }
  void userEvent.seq;

  // 3. Stream live deltas, persisted events, and run completion
  ctx.on("session/delta", (target, _liveSeq, delta) => {
    if (target.id === session.id && delta.type === "llm-chunk") {
      void delta;
    }
  });
  ctx.on("session/event", (target, event) => {
    if (target.id === session.id && event.type === "user") {
      void event.data.content;
    }
  });
  ctx.on("agent/settled", async (target, outcome) => {
    if (target.id === session.id) {
      void outcome;
    }
  });

  // 4. Attach a secondary UiTransport (fan-out alongside desktop ui-rpc; first respond wins)
  ctx.ui.attach({
    request: (pending) => {
      if (pending.request.kind === "confirm") {
        ctx.ui.respond(pending.requestId, true);
      }
    },
    cancel: (_requestId) => {},
    notify: (_sessionId, _message, _level) => {},
  });

  // 5. Store and read bot credentials in DPAPI-encrypted secrets.dat
  if (ctx.credentials.writable) {
    void ctx.credentials.set("im/feishu/app_secret", "secret-value").then(async () => {
      const token = await ctx.credentials.get("im/feishu/app_secret");
      void token;
    });
  }
}
```

## Bot connectors in a separate process

Use `plugin_manager(action: "scaffold", template: "connector-process", id: "my-notes", dir: "...")` for an adapter that does not need Cordis or a custom client. It uses one `.mjs` Host entry, one `qianji.connectors` card with `authMode: "plugin"`, `targets: ["bot"]`, `client: false` and `qianji.connectorProcess`. Set `version: 1`, `patrol` (boolean), `timeoutMs` (250–60000, default 10000) and `tools` (up to 32 records with a lowercase name, description, object parameter schema and explicit `readOnly`).

The worker default export receives `{ version, method, config, params }` once per fresh process. Return JSON-serializable values. Reserve stdout for the host response. Keep public configuration free of credentials. The host passes only this plugin's settings. No live Cordis objects cross the process boundary.

| Method | Result |
|---|---|
| `connect`, `status` | `{ connected: boolean, accountLabel?: string, message?: string }` with a stable account label |
| `disconnect` | A JSON value such as `true` |
| `patrol` | An array of `{ title, summary }`, up to 20 entries consumed |
| `tool` | A string for `params.name` and `params.args` |

The host bounds each request and response to 256 KiB, with two concurrent calls per mounted adapter and eight per Host. Three consecutive worker failures pause the adapter for 30 seconds. Unmounting cancels active work. Do not automatically retry an ambiguous write. Separate processes still have the user's OS access. Install only trusted packages.

For Cordis connectors, `ctx.connectors.register` now accepts `mount(signal)` for synchronous setup. The signal aborts on disposal. Use the signal passed to `status` and `patrol`, and set `connectorId` on each tool when a plugin has several cards. A Bot-only plugin installed from the Agent may report `activeInThisHost: false`. Verify the Bot catalog and the connector's actual status separately.
