/**
 * Skill discovery, enablement state, and Settings RPC handlers for `@qianji/prompt-context`.
 */
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { writeFileAtomic, writeJsonAtomic } from "@qianji/kernel";
import {
  ErrorCode,
  type SkillCreateResult,
  type SkillInfo,
  type SkillListResult,
  type SkillReadResult,
  type SkillScope,
} from "@qianji/protocol";
import { asObject, optCwd, optScope, reqExistingCwd, RpcError, type RpcMethodTable } from "@qianji/rpc";
import { canonicalSkillPath, getCachedScannedSkills } from "./cache.ts";

const MAX_SKILL_BYTES = 256 * 1024;

export interface Skill {
  name: string;
  description: string;
  path: string;
}

export interface PluginSkillSource {
  pluginId: string;
  dir: string;
  scope?: SkillScope;
}

export interface ManagedSkillEntry {
  name: string;
  description: string;
  path: string;
  scope: SkillScope;
  enabled: boolean;
  readOnly?: boolean;
  pluginId?: string;
}

export interface SkillsConfig {
  excludeBundledSkills?: readonly string[];
  dataDir: string;
  bundledSkillsDirs?: readonly string[] | (() => readonly string[]);
  pluginSkills?: (cwd?: string) => readonly PluginSkillSource[];
}

function resolvePluginSkillSources(
  pluginSkills: SkillsConfig["pluginSkills"],
  cwd?: string,
): readonly PluginSkillSource[] {
  return pluginSkills ? pluginSkills(cwd) : [];
}

export function normalizeSkillPathKey(filePath: string): string {
  const abs = canonicalSkillPath(filePath).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

export function resolveBundledSkillRoots(
  configured?: readonly string[] | (() => readonly string[]),
): string[] {
  const rawList = typeof configured === "function" ? configured() : configured ?? [];
  const candidates: string[] = [...rawList];
  const envDir = process.env.QIANJI_BUNDLED_SKILLS_DIR?.trim();
  if (envDir) candidates.push(envDir);

  const seen = new Set<string>();
  const resolved: string[] = [];
  for (const item of candidates) {
    if (!item || item.trim() === "") continue;
    const abs = resolve(item.trim());
    const key = normalizeSkillPathKey(abs);
    if (seen.has(key)) continue;
    seen.add(key);
    if (existsSync(abs)) {
      resolved.push(abs);
    }
  }
  return resolved;
}

export function skillsStatePath(dataDir: string): string {
  return join(dataDir, "skills.json");
}

export function readDisabledSkillKeys(dataDir: string): Set<string> {
  const file = skillsStatePath(dataDir);
  if (!existsSync(file)) return new Set();
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    const disabled = (parsed as { disabled?: unknown } | null)?.disabled;
    if (!Array.isArray(disabled)) return new Set();
    return new Set(
      disabled
        .filter((item): item is string => typeof item === "string" && item.trim() !== "")
        .map((item) => normalizeSkillPathKey(item)),
    );
  } catch {
    return new Set();
  }
}

export function setSkillEnabledState(dataDir: string, skillPath: string, enabled: boolean): void {
  const file = skillsStatePath(dataDir);
  let rawDisabled: string[] = [];
  if (existsSync(file)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      const existing = (parsed as { disabled?: unknown } | null)?.disabled;
      if (Array.isArray(existing)) {
        rawDisabled = existing.filter((item): item is string => typeof item === "string" && item.trim() !== "");
      }
    } catch {
      rawDisabled = [];
    }
  }
  const targetKey = normalizeSkillPathKey(skillPath);
  const filtered = rawDisabled.filter((item) => normalizeSkillPathKey(item) !== targetKey);
  if (!enabled) {
    filtered.push(canonicalSkillPath(skillPath));
  }
  writeJsonAtomic(file, { version: 1, disabled: filtered });
}

/** The `name` and `description` of a SKILL.md's front matter. */
export function readFrontMatter(text: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const fields: Record<string, string> = {};
  for (const line of match?.[1]?.split(/\r?\n/) ?? []) {
    const field = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
    if (field?.[1] !== undefined && field[2] !== undefined) fields[field[1]] = field[2].replace(/^["']|["']$/g, "").trim();
  }
  return fields;
}

interface ScannedSkill extends Skill {
  pathKey: string;
}

/** Skills under each dir; a later dir's skill replaces an earlier one of the same name. */
export function findSkills(dirs: readonly string[], options: { disabled?: ReadonlySet<string> } = {}): Skill[] {
  const dirsKey = dirs.map((dir) => resolve(dir)).join("\0");
  const scanned = getCachedScannedSkills<ScannedSkill[]>(dirsKey, () => {
    const entries: ScannedSkill[] = [];
    const deps: string[] = [];
    for (const dir of dirs) {
      deps.push(dir);
      if (!existsSync(dir)) continue;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const skillDir = join(dir, entry.name);
        const path = join(skillDir, "SKILL.md");
        deps.push(skillDir, path);
        if (!existsSync(path)) continue;
        const fields = readFrontMatter(readFileSync(path, "utf8"));
        const skillName = fields.name || entry.name;
        if (!fields.description) continue;
        entries.push({ name: skillName, description: fields.description, path, pathKey: normalizeSkillPathKey(path) });
      }
    }
    return { value: entries, deps };
  });

  const skills = new Map<string, Skill>();
  for (const entry of scanned) {
    if (options.disabled?.has(entry.pathKey)) continue;
    skills.set(entry.name, { name: entry.name, description: entry.description, path: entry.path });
  }
  return [...skills.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const SCOPE_RANK: Record<SkillScope, number> = {
  builtin: 0,
  user: 1,
  project: 2,
};

/** Discover all skills (enabled and disabled across builtin, plugin, user, and project tiers) for Settings management. */
export function discoverSkillEntries(
  dataDir: string,
  cwd?: string,
  bundledSkillsDirs?: readonly string[] | (() => readonly string[]),
  pluginSkills?: SkillsConfig["pluginSkills"],
): ManagedSkillEntry[] {
  const disabled = readDisabledSkillKeys(dataDir);
  const bundledRoots = resolveBundledSkillRoots(bundledSkillsDirs);
  const pluginSources = resolvePluginSkillSources(pluginSkills, cwd);
  const roots: Array<{ dir: string; scope: SkillScope; readOnly?: boolean; pluginId?: string }> = [
    ...bundledRoots.map((dir) => ({ dir, scope: "builtin" as const, readOnly: true })),
    ...pluginSources.map((source) => ({
      dir: source.dir,
      scope: source.scope ?? ("user" as const),
      readOnly: true,
      pluginId: source.pluginId,
    })),
    { dir: join(dataDir, "skills"), scope: "user" },
  ];
  const trimmedCwd = cwd?.trim();
  if (trimmedCwd) {
    roots.push({ dir: join(trimmedCwd, ".qianji", "skills"), scope: "project" });
    roots.push({ dir: join(trimmedCwd, ".agents", "skills"), scope: "project" });
    roots.push({ dir: join(trimmedCwd, ".claude", "skills"), scope: "project" });
  }
  const seenPaths = new Set<string>();
  const list: ManagedSkillEntry[] = [];
  for (const { dir, scope, readOnly, pluginId } of roots) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const path = resolve(join(dir, entry.name, "SKILL.md"));
      if (!existsSync(path)) continue;
      const key = normalizeSkillPathKey(path);
      if (seenPaths.has(key)) continue;
      seenPaths.add(key);
      const fields = readFrontMatter(readFileSync(path, "utf8"));
      const skillName = fields.name || entry.name;
      list.push({
        name: skillName,
        description: fields.description ?? "",
        path,
        scope,
        enabled: !disabled.has(key),
        ...(readOnly ? { readOnly: true } : {}),
        ...(pluginId === undefined ? {} : { pluginId }),
      });
    }
  }
  return list.sort((a, b) =>
    a.scope === b.scope ? a.name.localeCompare(b.name) : SCOPE_RANK[a.scope] - SCOPE_RANK[b.scope],
  );
}

/**
 * Ordered skill directories from lowest to highest precedence:
 * `builtin` (`bundled-skills`) < `user` (`~/.qianji/skills`) < `project` (`.claude` / `.agents` / `.qianji`).
 */
export function skillDirs(
  dataDir: string,
  cwd: string,
  bundledSkillsDirs?: readonly string[] | (() => readonly string[]),
  pluginSkills?: SkillsConfig["pluginSkills"],
): string[] {
  const bundled = resolveBundledSkillRoots(bundledSkillsDirs);
  const pluginDirs = resolvePluginSkillSources(pluginSkills, cwd).map((source) => source.dir);
  return [
    ...bundled,
    ...pluginDirs,
    join(dataDir, "skills"),
    join(cwd, ".claude", "skills"),
    join(cwd, ".agents", "skills"),
    join(cwd, ".qianji", "skills"),
  ];
}

function allowedSkillRoots(
  dataDir: string,
  cwd: string | undefined,
  bundledRoots: readonly string[],
): Array<{ root: string; readOnly: boolean }> {
  const roots: Array<{ root: string; readOnly: boolean }> = [
    ...bundledRoots.map((dir) => ({ root: canonicalSkillPath(dir), readOnly: true })),
    { root: canonicalSkillPath(join(dataDir, "skills")), readOnly: false },
  ];
  if (cwd !== undefined) {
    roots.push({ root: canonicalSkillPath(join(cwd, ".qianji", "skills")), readOnly: false });
    roots.push({ root: canonicalSkillPath(join(cwd, ".agents", "skills")), readOnly: false });
    roots.push({ root: canonicalSkillPath(join(cwd, ".claude", "skills")), readOnly: false });
  }
  return roots;
}

function resolveAllowedSkillFile(
  dataDir: string,
  cwd: string | undefined,
  rawPath: unknown,
  bundledRoots: readonly string[],
  options: { requireWritable?: boolean } = {},
): string {
  if (typeof rawPath !== "string" || rawPath.trim() === "") {
    throw new RpcError(ErrorCode.InvalidParams, "path must be a non-empty string");
  }
  const resolved = canonicalSkillPath(rawPath.trim());
  if (basename(resolved) !== "SKILL.md") {
    throw new RpcError(ErrorCode.InvalidParams, "技能文件路径必须指向 SKILL.md");
  }
  const fileKey = normalizeSkillPathKey(resolved);
  for (const { root, readOnly } of allowedSkillRoots(dataDir, cwd, bundledRoots)) {
    const rootPrefix = `${normalizeSkillPathKey(root)}/`;
    if (!fileKey.startsWith(rootPrefix)) continue;
    const rel = relative(root, resolved);
    const parts = rel.split(sep).filter(Boolean);
    if (parts.length === 2 && parts[1] === "SKILL.md" && parts[0] !== "." && parts[0] !== "..") {
      if (options.requireWritable && readOnly) {
        throw new RpcError(
          ErrorCode.InvalidParams,
          "内置技能为只读资源，不支持直接覆盖或删除；如需定制请在用户或项目目录创建同名技能覆盖。",
        );
      }
      return resolved;
    }
  }
  throw new RpcError(ErrorCode.InvalidParams, "不允许访问技能目录之外的路径");
}

function slugifySkillName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function runtimeSkills(config: SkillsConfig, cwd: string): Skill[] {
  const disabled = readDisabledSkillKeys(config.dataDir);
  for (const root of resolveBundledSkillRoots(config.bundledSkillsDirs)) {
    for (const id of config.excludeBundledSkills ?? []) disabled.add(normalizeSkillPathKey(join(root, id, "SKILL.md")));
  }
  return findSkills(skillDirs(config.dataDir, cwd, config.bundledSkillsDirs, config.pluginSkills), { disabled });
}

function listSkills(config: SkillsConfig, cwd: string | undefined): SkillInfo[] {
  const { dataDir, bundledSkillsDirs, pluginSkills } = config;
  return discoverSkillEntries(dataDir, cwd, bundledSkillsDirs, pluginSkills)
    .filter((entry) => entry.scope !== "builtin" || entry.pluginId || !config.excludeBundledSkills?.includes(basename(dirname(entry.path))))
    .map((entry) => ({ ...entry, trusted: true }));
}

function buildSkillMarkdown(skillName: string, description: string, body?: string): string {
  const cleanName = skillName.trim();
  const cleanDesc = description.trim().replace(/\r?\n/g, " ");
  const trimmedBody = body?.trim();
  const contentBody = trimmedBody && trimmedBody !== ""
    ? trimmedBody
    : [
        `# ${cleanName}`,
        "",
        "## 适用场景",
        cleanDesc,
        "",
        "## 执行步骤",
        "1. 先使用 `read` / `grep` 了解相关代码上下文。",
        "2. 按最小改动原则完成修改并补充测试。",
        "3. 运行测试确认通过后汇报结果。",
      ].join("\n");
  return `---\nname: ${cleanName}\ndescription: ${JSON.stringify(cleanDesc)}\n---\n\n${contentBody}\n`;
}

export function registerSkillRpc(rpcCtx: Context, pluginName: string, config: SkillsConfig): void {
  const { dataDir } = config;
  const getReadOnlyRoots = (cwd?: string) => [
    ...resolveBundledSkillRoots(config.bundledSkillsDirs),
    ...resolvePluginSkillSources(config.pluginSkills, cwd).map((source) => source.dir),
  ];
  const notifyCommands = () => {
    rpcCtx.get("commands")?.notifyChanged("skills");
  };
  const methods: RpcMethodTable<[raw: unknown]> = {
    "skill.list": (raw): SkillListResult => {
      const p = asObject(raw);
      return { skills: listSkills(config, optCwd(p)) };
    },
    "skill.read": (raw): SkillReadResult => {
      const p = asObject(raw);
      const cwd = optCwd(p);
      const file = resolveAllowedSkillFile(dataDir, cwd, p.path, getReadOnlyRoots(cwd));
      if (!existsSync(file)) throw new RpcError(ErrorCode.InvalidParams, `找不到技能文件：${file}`);
      const content = readFileSync(file, "utf8");
      const fields = readFrontMatter(content);
      // Echo the path as asked for: clients match it against `skill.list`, and `file` has junctions and 8.3 names resolved.
      return { path: String(p.path), content, name: fields.name || basename(dirname(file)), description: fields.description ?? "" };
    },
    "skill.create": (raw): SkillCreateResult => {
      const p = asObject(raw);
      const scope = optScope(p);
      const rawName = typeof p.name === "string" ? p.name.trim() : "";
      const rawDesc = typeof p.description === "string" ? p.description.trim() : "";
      if (rawName === "") throw new RpcError(ErrorCode.InvalidParams, "请填写技能标识名称（如 fix-ci）");
      const slug = slugifySkillName(rawName);
      if (slug === "" || !/^[a-z0-9][a-z0-9._-]*$/.test(slug)) {
        throw new RpcError(ErrorCode.InvalidParams, "技能标识只能包含英文字母、数字、点、下划线和连字符");
      }
      if (rawDesc === "") throw new RpcError(ErrorCode.InvalidParams, "请填写技能触发描述（description）");
      const cwd = scope === "project" ? reqExistingCwd(p) : optCwd(p);
      const rootDir = scope === "project" && cwd !== undefined ? join(cwd, ".qianji", "skills") : join(dataDir, "skills");
      const skillFile = resolve(join(rootDir, slug, "SKILL.md"));
      if (existsSync(skillFile)) throw new RpcError(ErrorCode.InvalidParams, `技能 ${slug} 已存在`);
      const content = buildSkillMarkdown(slug, rawDesc, typeof p.body === "string" ? p.body : undefined);
      writeFileAtomic(skillFile, content);
      setSkillEnabledState(dataDir, skillFile, true);
      notifyCommands();
      return {
        skill: { name: slug, description: rawDesc, path: skillFile, scope, enabled: true, trusted: true },
        content,
      };
    },
    "skill.save": (raw): SkillListResult => {
      const p = asObject(raw);
      const cwd = optCwd(p);
      const file = resolveAllowedSkillFile(dataDir, cwd, p.path, getReadOnlyRoots(cwd), { requireWritable: true });
      if (typeof p.content !== "string") throw new RpcError(ErrorCode.InvalidParams, "content must be a string");
      if (Buffer.byteLength(p.content, "utf8") > MAX_SKILL_BYTES) {
        throw new RpcError(ErrorCode.InvalidParams, "SKILL.md 内容不能超过 256 KB");
      }
      const fields = readFrontMatter(p.content);
      if (!fields.description || fields.description.trim() === "") {
        throw new RpcError(ErrorCode.InvalidParams, "SKILL.md 顶部 Frontmatter 必须包含非空的 description 字段");
      }
      writeFileAtomic(file, p.content);
      notifyCommands();
      return { skills: listSkills(config, cwd) };
    },
    "skill.toggle": (raw): SkillListResult => {
      const p = asObject(raw);
      const cwd = optCwd(p);
      const file = resolveAllowedSkillFile(dataDir, cwd, p.path, getReadOnlyRoots(cwd));
      if (typeof p.enabled !== "boolean") throw new RpcError(ErrorCode.InvalidParams, "enabled must be a boolean");
      setSkillEnabledState(dataDir, file, p.enabled);
      notifyCommands();
      return { skills: listSkills(config, cwd) };
    },
    "skill.delete": (raw): SkillListResult => {
      const p = asObject(raw);
      const cwd = optCwd(p);
      const file = resolveAllowedSkillFile(dataDir, cwd, p.path, getReadOnlyRoots(cwd), { requireWritable: true });
      rmSync(dirname(file), { recursive: true, force: true });
      setSkillEnabledState(dataDir, file, true);
      notifyCommands();
      return { skills: listSkills(config, cwd) };
    },
  };

  for (const [method, handler] of Object.entries(methods)) {
    rpcCtx.effect(() => rpcCtx.rpc.method(method, handler), `${pluginName}: ${method}`);
  }
}
