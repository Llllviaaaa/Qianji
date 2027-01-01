import type { McpServerConfig } from "../../types";
import { formatShellArgLine, parseShellArgLine } from "./pluginHelpers";

interface Credential {
  key: string;
  value: string;
  savedKey?: string;
}

export interface ServerDraft {
  transport: "http" | "stdio";
  name: string;
  target: string;
  cwd: string;
  credentials: Credential[];
  inheritEnvironment: boolean;
  trustedReadOnly: boolean;
  presetId?: string;
}

export function serverDraft(transport: ServerDraft["transport"], cwd: string, server?: McpServerConfig): ServerDraft {
  const local = transport === "stdio";
  const credentials = local ? server?.env : server?.headers;
  return {
    transport, name: server?.name ?? "",
    target: !server ? "" : local ? formatShellArgLine([server.command, ...server.args]) : server.url,
    cwd: server?.cwd ?? (local ? cwd.trim() : ""),
    credentials: Object.keys(credentials ?? {}).map(key => ({ key, savedKey: key, value: "" })),
    inheritEnvironment: server?.inheritEnvironment ?? false,
    trustedReadOnly: server?.trustedReadOnly ?? false,
  };
}

function credentialProblem(rows: Credential[], local: boolean): string | undefined {
  const known = new Set<string>();
  for (const row of rows) {
    const key = row.key.trim();
    if (!key && !row.value) continue;
    if (!key || (!row.value && !row.savedKey)) return "请同时填写名称和值，或移除这一行。";
    if (local ? /[=\s\0]/.test(key) : !/^[!#$%&'*+.^_`|~\w-]+$/.test(key)) {
      return local ? "变量名中不能包含空格和等号。" : "请使用有效的请求头名称，例如 Authorization。";
    }
    if (local ? row.value.includes("\0") : /[\r\n\0]/.test(row.value)) {
      return local ? "环境变量值中不能包含空字符。" : "请求头值中不能包含换行或空字符。";
    }
    const normalized = local ? key : key.toLowerCase();
    if (known.has(normalized)) return "名称重复，请保留一行。";
    known.add(normalized);
  }
}

function nextId(candidate: string, servers: readonly McpServerConfig[]) {
  const base = candidate.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-|-$/g, "") || "mcp";
  const ids = new Set(servers.map(s => s.id));
  let id = base;
  let n = 2;
  while (ids.has(id)) id = base + "-" + n++;
  return id;
}

export function validateServer(draft: ServerDraft, servers: readonly McpServerConfig[], initial?: McpServerConfig):
  { error: string; field: "credentials" | "target" } | { server: McpServerConfig } {
  const { transport, credentials, trustedReadOnly } = draft;
  const local = transport === "stdio";
  const target = draft.target.trim();
  const [command = "", ...args] = local ? parseShellArgLine(target) : [];
  let suggestion = command;
  if (local) {
    if (target.includes("\0")) return { field: "target", error: "启动命令中不能包含空字符。" };
    if (!command.trim()) return { field: "target", error: "请填写启动命令，并检查路径两边的引号是否成对。" };
  } else {
    if (!/^https?:\/\/[^/\s]+/i.test(target) || /\s/.test(target) || !URL.canParse(target)) {
      return { field: "target", error: "请输入完整的 http:// 或 https:// 地址。" };
    }
    const url = new URL(target);
    if (url.username || url.password) {
      return { field: "target", error: "请移除地址里的账号和密码，使用请求头传递凭证。" };
    }
    suggestion = url.hostname;
  }
  const problem = credentialProblem(credentials, local);
  if (problem) return { field: "credentials", error: problem };
  const previous = local ? initial?.env : initial?.headers;
  // The desktop shell resolves redacted placeholders by server id and the original key.
  const values = Object.fromEntries(credentials.filter(row => row.key.trim()).map(row => [
    row.key.trim(), row.value || (row.savedKey && previous?.[row.savedKey]) || "",
  ]));
  const name = draft.name.trim() || suggestion;
  return { server: {
    ...initial, name, id: initial?.id ?? nextId(draft.presetId ?? name, servers),
    enabled: initial?.enabled ?? true, transport, command, args,
    cwd: local ? draft.cwd.trim() : "", inheritEnvironment: local && draft.inheritEnvironment,
    env: local ? values : initial?.env ?? {}, headers: local ? initial?.headers ?? {} : values,
    url: local ? "" : target, trustedReadOnly,
  } };
}
