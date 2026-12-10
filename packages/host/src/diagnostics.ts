/**
 * Settings › 调试 (docs/archive/REFACTOR_V2_P7.md, 3.3): where the logs are, and a
 * diagnostics bundle the user saves and can attach to a report. The bundle is
 * a zip of the last week's logs (the Host's and the desktop's, both in
 * `<dataDir>/logs`), the versions involved, and `harness.json`; every file in
 * it is redacted again on the way in.
 */
import { zip, type ZipEntry } from "@qianji/kernel";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { arch, platform, release } from "node:os";
import { isAbsolute, join } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { ErrorCode, redactSensitiveText } from "@qianji/protocol";
import { RpcError } from "@qianji/rpc";

export const name = "qianji-diagnostics";
export const inject = ["rpc", "hostInfo"];

export interface DiagnosticsLogsResult {
  dir: string;
}

export interface DiagnosticsExportResult {
  path: string;
  files: string[];
}

const redacted = (text: string): Buffer => Buffer.from(redactSensitiveText(text), "utf8");

/** What goes in the bundle: logs, versions and config, all redacted. */
export function diagnosticsEntries(dataDir: string, about: Record<string, unknown>): ZipEntry[] {
  const entries: ZipEntry[] = [{ name: "about.json", data: redacted(`${JSON.stringify(about, null, 2)}\n`) }];
  const config = join(dataDir, "harness.json");
  if (existsSync(config)) entries.push({ name: "harness.json", data: redacted(readFileSync(config, "utf8")) });
  const logs = join(dataDir, "logs");
  if (existsSync(logs)) {
    for (const file of readdirSync(logs).filter((name) => name.endsWith(".log") || name.endsWith(".jsonl")).sort()) {
      entries.push({ name: `logs/${file}`, data: redacted(readFileSync(join(logs, file), "utf8")) });
    }
  }
  return entries;
}

export function apply(ctx: Context): void {
  const logsDir = () => join(ctx.hostInfo.dataDir, "logs");

  ctx.effect(() => ctx.rpc.method("diagnostics.logs", (): DiagnosticsLogsResult => ({ dir: logsDir() })), "diagnostics.logs");

  ctx.effect(() => ctx.rpc.method("diagnostics.export", (params): DiagnosticsExportResult => {
    const { path, desktop } = (params ?? {}) as { path?: unknown; desktop?: unknown };
    if (typeof path !== "string" || !isAbsolute(path)) throw new RpcError(ErrorCode.InvalidParams, "diagnostics.export needs an absolute path");
    const about = {
      createdAt: new Date().toISOString(),
      host: { version: ctx.hostInfo.version, protocolVersion: ctx.hostInfo.protocolVersion, startedAt: ctx.hostInfo.startedAt.toISOString() },
      ...(typeof desktop === "object" && desktop !== null ? { desktop } : {}),
      runtime: { platform: platform(), release: release(), arch: arch(), versions: process.versions },
    };
    const entries = diagnosticsEntries(ctx.hostInfo.dataDir, about);
    writeFileSync(path, zip(entries));
    return { path, files: entries.map((entry) => entry.name) };
  }), "diagnostics.export");
}
