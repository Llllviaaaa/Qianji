/**
 * Tauri, faked for the browser E2E suite (docs/archive/REFACTOR_V2_P7.md, 3.4).
 * `vite build --mode e2e` loads this before the app (vite.config.ts); no
 * other build contains it. It answers the desktop's own commands with fixed
 * data and points the app at the Harness Host the test started, given in the
 * URL: `?host=<base url>&token=<token>&workspace=<dir>`.
 *
 * Commands it does not know answer `null` and are logged, so a scenario that
 * needs one more shows it in the console.
 */
import { STORAGE_KEYS } from "../lib/storageKeys";
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type GitSnapshot,
  type ProjectConfig,
} from "../types";

type Args = Record<string, unknown> | undefined;

interface E2eStubWindow {
  __E2E_APP_VERSION__?: string;
  __E2E_INITIAL_SETTINGS__?: Partial<AppSettings>;
  __E2E_SAVE_PATH__?: string;
  __E2E_OPEN_PATH__?: string;
  __E2E_QUICK_CHAT_DIR__?: string;
  __E2E_GIT_SNAPSHOT__?: GitSnapshot;
  __E2E_LAST_TURN__?: GitSnapshot & { startedAt: number };
  __E2E_GIT_REPO_ROOT__?: string | null;
  __E2E_GIT_OPENED_ROOT__?: string;
}

const e2eWin = window as unknown as E2eStubWindow;

const params = new URLSearchParams(window.location.search);
const baseUrl = params.get("host") ?? "";
const token = params.get("token") ?? "";
const workspace = params.get("workspace") ?? "";
if (workspace !== "") window.localStorage.setItem(STORAGE_KEYS.lastWorkspace, workspace);

let settings: AppSettings = { ...DEFAULT_SETTINGS, ...e2eWin.__E2E_INITIAL_SETTINGS__ };
const projects: ProjectConfig[] = workspace === "" ? [] : [{ path: workspace, name: workspace.split(/[\\/]/).pop() ?? workspace, pinned: false, hidden: false }];
const git: GitSnapshot = { isRepository: false, files: [], diff: "" };

/** What a test can read back: the commands the app sent, in order. */
const calls: Array<{ command: string; args: Args }> = [];

const callbacks = new Map<number, (payload: unknown) => void>();
let nextCallback = 0;

const stubDirs = new Set<string>();
const stubFiles = new Map<string, string>([["notes.txt", "hello from the workspace\n"]]);

const commands: Record<string, (args: Args) => unknown> = {
  harness_endpoint: () => ({ baseUrl, token }),
  restart_harness_host: () => null,
  get_settings: () => settings,
  set_settings: (args) => {
    settings = { ...settings, ...((args?.settings ?? {}) as Partial<AppSettings>) };
    return null;
  },
  list_projects_cmd: () => projects,
  register_project_cmd: () => null,
  save_project_cmd: () => null,
  git_snapshot: () => e2eWin.__E2E_GIT_SNAPSHOT__ ?? git,
  git_last_turn_snapshot: () => e2eWin.__E2E_LAST_TURN__ ?? null,
  git_review_snapshot: () => e2eWin.__E2E_GIT_SNAPSHOT__ ?? git,
  git_repository_root: () => (e2eWin.__E2E_GIT_REPO_ROOT__ !== undefined ? e2eWin.__E2E_GIT_REPO_ROOT__ : null),
  git_repository_root_as_opened: () => e2eWin.__E2E_GIT_OPENED_ROOT__ ?? e2eWin.__E2E_GIT_REPO_ROOT__ ?? null,
  git_list_branches: () => [],
  git_list_commits: () => [],
  git_default_branch: () => "main",
  list_worktrees: () => [],
  list_workspace_dir: (args) => {
    const prefix = typeof args?.path === "string" ? args.path.replace(/^\/+|\/+$/g, "") : "";
    const seenDirs = new Set<string>();
    const entries: Array<{ name: string; path: string; isDir: boolean }> = [];
    if (!prefix) for (const name of stubDirs) {
      seenDirs.add(name);
      entries.push({ name, path: name, isDir: true });
    }
    for (const filePath of stubFiles.keys()) {
      if (prefix !== "" && !filePath.startsWith(`${prefix}/`)) continue;
      const rest = prefix === "" ? filePath : filePath.slice(prefix.length + 1);
      const slash = rest.indexOf("/");
      if (slash < 0) {
        entries.push({ name: rest, path: filePath, isDir: false });
      } else {
        const dirName = rest.slice(0, slash);
        const dirPath = prefix === "" ? dirName : `${prefix}/${dirName}`;
        if (!seenDirs.has(dirPath)) {
          seenDirs.add(dirPath);
          entries.push({ name: dirName, path: dirPath, isDir: true });
        }
      }
    }
    return entries;
  },
  search_workspace_files: (args) => {
    const q = (typeof args?.query === "string" ? args.query : "").toLowerCase();
    return [...stubFiles.keys()]
      .filter((p) => p.toLowerCase().includes(q))
      .map((p) => ({ name: p.split("/").pop() ?? p, path: p, isDir: false }));
  },
  cancel_workspace_search: () => null,
  // Resolve only files seeded into this in-memory project, including nested tree entries.
  read_attachment: (args) => {
    const path = String(args?.file ?? "");
    const absolute = path.replaceAll("\\", "/");
    const root = workspace.replaceAll("\\", "/") + "/";
    const relative = absolute.startsWith(root) ? absolute.slice(root.length) : "";
    const text = stubFiles.get(relative);
    if (text === undefined || relative.split("/").some(part => !part || part === "." || part === "..")) {
      throw new Error("This attachment is not part of the test workspace");
    }
    const fileName = relative.split("/").pop() ?? relative;
    return { path, fileName, mimeType: "text/plain", kind: "text",
      text, size: new TextEncoder().encode(text).byteLength };
  },
  read_workspace_file: (args) => {
    const path = (typeof args?.path === "string" ? args.path : "").replaceAll("\\", "/");
    const text = stubFiles.get(path) ?? "";
    return {
      path,
      fileName: path.split("/").pop() ?? path,
      text,
      truncated: false,
      isBinary: false,
      size: text.length,
    };
  },
  create_workspace_entry: (args) => {
    const name = String(args?.name ?? "");
    if (!name || /[\\/:*?"<>|]/.test(name) || name.endsWith(".")) throw new Error("请填写有效的名称。");
    if (stubFiles.has(name) || stubDirs.has(name)) throw new Error("这个名称已存在，请换一个名称。");
    if (args?.directory) stubDirs.add(name);
    else stubFiles.set(name, "");
    return null;
  },
  write_workspace_file: (args) => {
    const path = (typeof args?.path === "string" ? args.path : "").replaceAll("\\", "/");
    const content = typeof args?.content === "string" ? args.content : "";
    if (path !== "") stubFiles.set(path, content);
    return null;
  },
  open_workspace_in_file_manager: () => null,
  list_workspace_editors: () => [],
  list_terminal_apps: () => [],
  terminal_shells: () => [],
  terminal_create: () => null,
  terminal_write: () => null,
  terminal_resize: () => null,
  terminal_close: () => null,
  list_resources: () => [],
  quick_chat_dir: () => settings.defaultWorkspace?.trim() || e2eWin.__E2E_QUICK_CHAT_DIR__ || workspace,
  "plugin:event|listen": () => ++nextCallback,
  "plugin:event|unlisten": () => null,
  "plugin:event|emit": () => null,
  "plugin:app|version": () => e2eWin.__E2E_APP_VERSION__ ?? "0.0.0-e2e",
  desktop_update_check: () => null,
  desktop_update_download: () => null,
  desktop_update_install: () => null,
  // `confirm` and `ask` are `message` with buttons; it answers with the label
  // pressed, and the stub always presses the first (OK / Yes).
  "plugin:dialog|message": (args) => {
    const buttons = args?.buttons as string | Record<string, unknown> | undefined;
    if (buttons === undefined) return "Ok";
    if (typeof buttons === "string") return buttons.startsWith("Yes") ? "Yes" : "Ok";
    const custom = Object.values(buttons)[0];
    return Array.isArray(custom) ? custom[0] : custom;
  },
  // A save dialog answers with the path the test put on window.__E2E_SAVE_PATH__.
  "plugin:dialog|save": () => (window as unknown as { __E2E_SAVE_PATH__?: string }).__E2E_SAVE_PATH__ ?? null,
  "plugin:dialog|open": () => (window as unknown as { __E2E_OPEN_PATH__?: string }).__E2E_OPEN_PATH__ ?? null,
  open_file_in_default_app: () => null,
  "plugin:opener|open_path": () => null,
  "plugin:opener|open_url": () => null,
};

Object.assign(window, {
  __E2E_TAURI_CALLS__: calls,
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    async invoke(command: string, args?: Args) {
      calls.push({ command, args });
      const handler = commands[command];
      if (handler !== undefined) return handler(args);
      // No system menus here: right-click menus fall back to the ones drawn in the page.
      if (command.startsWith("plugin:menu|")) throw new Error("system menus are not available in the stub");
      if (!command.startsWith("plugin:window|") && !command.startsWith("plugin:webview|")) {
        // eslint-disable-next-line no-console -- the suite reads unanswered commands from the console
        console.info(`[tauri-stub] ${command} answered null`);
      }
      return null;
    },
    transformCallback(callback: (payload: unknown) => void) {
      const id = ++nextCallback;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback(id: number) {
      callbacks.delete(id);
    },
    convertFileSrc: (path: string) => path,
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => undefined },
});
