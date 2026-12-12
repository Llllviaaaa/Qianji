/**
 * Action execution and confirmation gating for the built-in `plugin_manager`
 * Agent development tool.
 */
import { leavesDirectory } from "@qianji/kernel";
import { existsSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { errorMessage, isRecord, type PluginInfo } from "@qianji/protocol";
import { textOutput, type ToolEnv, type ToolOutput } from "@qianji/tools";
import "@qianji/permissions";
import "@qianji/session";
import "@qianji/ui";
import { canonicalPath } from "./plugin-paths.ts";
import type { PluginManager } from "./plugin-manager.ts";
import {
  isPluginTemplateKind,
  PLUGIN_TEMPLATE_KINDS,
  scaffoldPluginFiles,
  slugifyPluginFolder,
} from "./plugin-scaffold.ts";
import { verifyPluginDirectory } from "./plugin-verify.ts";

export interface PluginDevToolsConfig {
  manager: () => PluginManager | undefined;
  pluginTypesDir?: string | (() => string | undefined);
}

export function resolvePluginTypesDir(config: PluginDevToolsConfig): string | undefined {
  const raw = typeof config.pluginTypesDir === "function" ? config.pluginTypesDir() : config.pluginTypesDir;
  if (raw && existsSync(raw)) return canonicalPath(raw);
  const envDir = process.env.QIANJI_PLUGIN_TYPES_DIR?.trim();
  if (envDir && existsSync(envDir)) return canonicalPath(envDir);
  return undefined;
}

export function summarizePluginInfo(plugin: PluginInfo): Record<string, unknown> {
  return {
    id: plugin.id,
    name: plugin.name,
    version: plugin.version,
    tier: plugin.tier,
    status: plugin.status,
    enabled: plugin.enabled,
    hasHost: plugin.hasHost,
    hasClient: plugin.hasClient,
    ...(plugin.clientEtag === undefined ? {} : { clientEtag: plugin.clientEtag }),
    ...(plugin.dir === undefined ? {} : { dir: plugin.dir }),
    watch: plugin.watch,
    ...(plugin.inject === undefined ? {} : { inject: plugin.inject }),
    ...(plugin.provides === undefined ? {} : { provides: plugin.provides }),
    ...(plugin.missingInject === undefined ? {} : { missingInject: plugin.missingInject }),
    ...(plugin.error === undefined ? {} : { error: plugin.error }),
    ...(plugin.clientError === undefined ? {} : { clientError: plugin.clientError }),
  };
}

async function requireApprovalIfNeeded(
  ctx: Context,
  env: ToolEnv,
  title: string,
  message: string,
): Promise<{ ok: true } | { ok: false; output: ToolOutput }> {
  const permissions = ctx.get("permissions");
  if (permissions !== undefined) {
    const session = await ctx.sessions.get(env.sessionId);
    const effective = session === undefined
      ? permissions.defaultModes().effective
      : permissions.modes(session).effective;
    if (effective === "read-only") {
      return { ok: false, output: textOutput("Qianji is in read-only mode; plugin mutations are not permitted.", true) };
    }
    if (effective === "full-access") {
      return { ok: true };
    }
  }
  if (!ctx.ui.canAsk(env.sessionId)) {
    return { ok: false, output: textOutput("Confirmation required for plugin mutation, but no interactive UI is attached.", true) };
  }
  const confirmed = await ctx.ui.confirm(env.sessionId, title, message, env.signal);
  if (!confirmed) {
    return { ok: false, output: textOutput(`${title} denied by user.`, true) };
  }
  return { ok: true };
}

export async function executePluginManagerAction(
  ctx: Context,
  config: PluginDevToolsConfig,
  args: Record<string, unknown>,
  env: ToolEnv,
): Promise<ToolOutput> {
  const action = typeof args.action === "string" ? args.action.trim() : "";
  const manager = config.manager();

  const resolveTargetDir = (rawTarget: unknown, fallbackSubdir?: string): string | undefined => {
    if (typeof rawTarget === "string" && rawTarget.trim() !== "") {
      const trimmed = rawTarget.trim();
      return isAbsolute(trimmed) ? resolve(trimmed) : resolve(env.cwd, trimmed);
    }
    if (fallbackSubdir !== undefined) {
      return resolve(env.cwd, fallbackSubdir);
    }
    return undefined;
  };
  const requestedDirArg = args.dir ?? args.target;

  if (action === "list") {
    if (manager === undefined) {
      return textOutput("PluginManager is not attached to this Host instance.", true);
    }
    const plugins = await manager.list(env.cwd);
    const idFilter = typeof args.id === "string" && args.id.trim() !== "" ? args.id.trim() : undefined;
    const items = (idFilter ? plugins.filter((item) => item.id === idFilter) : plugins).map(summarizePluginInfo);
    return textOutput(JSON.stringify({ count: items.length, plugins: items }, null, 2));
  }

  if (action === "verify") {
    const targetDir = resolveTargetDir(requestedDirArg);
    if (targetDir === undefined) {
      return textOutput('`dir` (or `target`) directory path is required for action="verify".', true);
    }
    const report = await verifyPluginDirectory(targetDir);
    return textOutput(JSON.stringify(report, null, 2), !report.ok);
  }

  if (action === "scaffold") {
    const pluginId = typeof args.id === "string" ? args.id.trim() : "";
    if (pluginId === "") {
      return textOutput('`id` is required for action="scaffold" (e.g. "csv-viewer").', true);
    }
    const rawTemplate = typeof args.template === "string" && args.template.trim() !== ""
      ? args.template.trim()
      : "fullstack-panel";
    if (!isPluginTemplateKind(rawTemplate)) {
      return textOutput(
        `Invalid template "${rawTemplate}". Expected one of: ${PLUGIN_TEMPLATE_KINDS.join(", ")}.`,
        true,
      );
    }
    const slug = slugifyPluginFolder(pluginId);
    const targetDir = resolveTargetDir(requestedDirArg, join("plugins", slug));
    if (targetDir === undefined) {
      return textOutput("Unable to resolve target scaffold directory.", true);
    }
    const relToWorkspace = relative(resolve(env.cwd), targetDir);
    if (leavesDirectory(relToWorkspace)) {
      return textOutput(
        `Scaffold target must stay inside the current workspace (${env.cwd}), got: ${targetDir}`,
        true,
      );
    }

    const gate = await requireApprovalIfNeeded(
      ctx,
      env,
      "创建插件工程骨架？",
      `插件 ID：${pluginId}\n模板类型：${rawTemplate}\n目标目录：${targetDir}`,
    );
    if (!gate.ok) return gate.output;

    try {
      const typesDir = resolvePluginTypesDir(config);
      const files = scaffoldPluginFiles({
        pluginId,
        template: rawTemplate,
        targetDir,
        ...(typeof args.name === "string" ? { displayName: args.name } : {}),
        ...(typeof args.description === "string" ? { description: args.description } : {}),
        ...(typesDir === undefined ? {} : { pluginTypesDir: typesDir }),
      });
      return textOutput(
        JSON.stringify(
          {
            ok: true,
            pluginId,
            template: rawTemplate,
            dir: targetDir,
            files,
            nextStep: "Edit files as needed, then run plugin_manager(action: 'verify', dir) before install_local.",
          },
          null,
          2,
        ),
      );
    } catch (error) {
      return textOutput(`Failed to scaffold plugin: ${errorMessage(error)}`, true);
    }
  }

  if (manager === undefined) {
    return textOutput("PluginManager is not attached to this Host instance.", true);
  }

  if (action === "install_local") {
    const targetDir = resolveTargetDir(requestedDirArg);
    if (targetDir === undefined) {
      return textOutput('`dir` (or `target`) directory path is required for action="install_local".', true);
    }
    // Always pre-flight verify before prompting or linking so broken plugins never get installed blindly.
    const verification = await verifyPluginDirectory(targetDir);
    if (!verification.ok) {
      return textOutput(
        JSON.stringify(
          {
            ok: false,
            stage: "pre-install-verify",
            message: "Pre-flight verification failed; fix errors before calling install_local.",
            verification,
          },
          null,
          2,
        ),
        true,
      );
    }

    const linkMode = typeof args.link === "boolean" ? args.link : true;
    const watchMode = typeof args.watch === "boolean" ? args.watch : linkMode;

    const gate = await requireApprovalIfNeeded(
      ctx,
      env,
      "安装并启用本地开发插件？",
      `插件名称：${verification.name ?? verification.pluginId} (${verification.pluginId})\n目录路径：${verification.target}\n模式：${linkMode ? "开发链接模式 (支持毫秒级热重载)" : "复制安装模式"}`,
    );
    if (!gate.ok) return gate.output;

    try {
      const result = await manager.install({
        channel: "local",
        spec: verification.target,
        link: linkMode,
        watch: watchMode,
      });
      return textOutput(
        JSON.stringify(
          {
            ok: result.plugin !== undefined && !result.plugin.error && !result.plugin.clientError &&
              (result.plugin.status === "active" || (result.plugin.status === "disabled" && !result.plugin.targets?.includes("agent") &&
                result.plugin.targets?.includes("bot") === true)),
            activeInThisHost: result.plugin?.status === "active",
            plugin: result.plugin ? summarizePluginInfo(result.plugin) : null,
            warnings: verification.warnings,
          },
          null,
          2,
        ),
        result.plugin?.error !== undefined,
      );
    } catch (error) {
      return textOutput(`install_local failed: ${errorMessage(error)}`, true);
    }
  }

  if (action === "reload") {
    const pluginId = typeof args.id === "string" && args.id.trim() !== "" ? args.id.trim() : undefined;
    const gate = await requireApprovalIfNeeded(
      ctx,
      env,
      "重载插件？",
      pluginId ? `目标插件：${pluginId}` : "目标：重载全部可热插拔插件",
    );
    if (!gate.ok) return gate.output;
    try {
      const result = await manager.reload(pluginId, env.cwd);
      return textOutput(
        JSON.stringify(
          {
            ok: pluginId === undefined ? true : result.plugin?.error === undefined,
            plugin: result.plugin ? summarizePluginInfo(result.plugin) : undefined,
            totalPlugins: result.plugins.length,
          },
          null,
          2,
        ),
        result.plugin?.error !== undefined,
      );
    } catch (error) {
      return textOutput(`reload failed: ${errorMessage(error)}`, true);
    }
  }

  if (action === "enable" || action === "disable") {
    const pluginId = typeof args.id === "string" ? args.id.trim() : "";
    if (pluginId === "") {
      return textOutput(`\`id\` is required for action="${action}".`, true);
    }
    const gate = await requireApprovalIfNeeded(
      ctx,
      env,
      action === "enable" ? "启用插件？" : "停用插件？",
      `目标插件：${pluginId}`,
    );
    if (!gate.ok) return gate.output;
    try {
      const existing = (await manager.list(env.cwd)).find((item) => item.id === pluginId);
      const wsOpt = existing?.tier === "workspace" ? { workspace: existing.workspace ?? env.cwd } : {};
      const result = await manager.setEnabled(pluginId, action === "enable", wsOpt);
      return textOutput(
        JSON.stringify(
          {
            ok: true,
            plugin: result.plugin ? summarizePluginInfo(result.plugin) : null,
          },
          null,
          2,
        ),
      );
    } catch (error) {
      return textOutput(`${action} failed: ${errorMessage(error)}`, true);
    }
  }

  if (action === "configure") {
    const pluginId = typeof args.id === "string" ? args.id.trim() : "";
    if (pluginId === "") {
      return textOutput('`id` is required for action="configure".', true);
    }
    const nextConfig = isRecord(args.config) ? args.config : undefined;
    if (nextConfig === undefined) {
      return textOutput('`config` object is required for action="configure".', true);
    }
    const gate = await requireApprovalIfNeeded(
      ctx,
      env,
      "修改插件配置？",
      `目标插件：${pluginId}\n新配置：\n${JSON.stringify(nextConfig, null, 2)}`,
    );
    if (!gate.ok) return gate.output;
    try {
      const existing = (await manager.list(env.cwd)).find((item) => item.id === pluginId);
      const wsOpt = existing?.tier === "workspace" ? { workspace: existing.workspace ?? env.cwd } : {};
      const result = await manager.configure(pluginId, nextConfig, wsOpt);
      return textOutput(
        JSON.stringify(
          {
            ok: true,
            plugin: result.plugin ? summarizePluginInfo(result.plugin) : null,
          },
          null,
          2,
        ),
      );
    } catch (error) {
      return textOutput(`configure failed: ${errorMessage(error)}`, true);
    }
  }

  if (action === "remove") {
    const pluginId = typeof args.id === "string" ? args.id.trim() : "";
    if (pluginId === "") {
      return textOutput('`id` is required for action="remove".', true);
    }
    const gate = await requireApprovalIfNeeded(
      ctx,
      env,
      "移除已安装插件？",
      `目标插件：${pluginId}`,
    );
    if (!gate.ok) return gate.output;
    try {
      const result = await manager.remove(pluginId, env.cwd);
      return textOutput(
        JSON.stringify(
          {
            ok: true,
            removedId: pluginId,
            remainingPlugins: result.plugins.length,
          },
          null,
          2,
        ),
      );
    } catch (error) {
      return textOutput(`remove failed: ${errorMessage(error)}`, true);
    }
  }

  return textOutput(
    `Unknown plugin_manager action "${action}". Expected one of: list, verify, scaffold, install_local, reload, enable, disable, configure, remove.`,
    true,
  );
}
