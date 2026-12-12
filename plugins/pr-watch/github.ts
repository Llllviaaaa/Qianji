import { execFile } from "node:child_process";
import { parsePull, type WatchEventKind } from "./shared.ts";

export interface Observation {
  sha: string;
  state: "open" | "closed" | "merged";
  events: { kind: WatchEventKind; id: number }[];
}

export type RunGh = (args: string[], signal: AbortSignal) => Promise<string>;

/** Only fixed, local diagnostics can reach the inbox. */
export class GitHubReadError extends Error {}

export function localGh(dataDir: string): RunGh {
  return (args, signal) => new Promise((accept, reject) => {
    execFile("gh", args, {
      cwd: dataDir, signal, windowsHide: true, timeout: 15_000, maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_HOST: "github.com", GH_DEBUG: "" },
    }, (error, stdout, stderr) => {
      if (!error) return accept(stdout);
      // CLI failures can echo private metadata or credentials. Never pass their text to the UI or disk.
      if (String(error.code) === "ENOENT") reject(new GitHubReadError("未找到 gh。请安装 GitHub CLI 并登录 github.com。"));
      else if (/HTTP 401|gh auth login|not logged|authentication required/i.test(stderr)) {
        reject(new GitHubReadError("GitHub 登录不可用，请在终端运行 gh auth login 后重试。"));
      } else if (/HTTP 403|HTTP 404|rate limit/i.test(stderr)) {
        reject(new GitHubReadError("GitHub 拒绝访问、资源不存在或请求次数超限。请检查仓库权限和 PR 地址。"));
      } else reject(new GitHubReadError("读取 GitHub 失败，请检查网络和 gh auth status 后重试。"));
    });
  });
}

const invalid = () => new GitHubReadError("GitHub 返回了无法识别的数据，未更新跟进记录。");

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}

function eventId(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) throw invalid();
  return value;
}

/** Project JSON inside gh. No comment bodies, check logs, annotation messages or auth tokens cross this boundary. */
export class GitHubReader {
  constructor(private readonly run: RunGh) {}

  private async query(endpoint: string, select: string, signal: AbortSignal, pages = false) {
    const output = await this.run([
      "api", "--hostname", "github.com", "--method", "GET", endpoint,
      ...(pages ? ["--paginate"] : []), "--jq", `(${select}) | @json`,
    ], signal);
    try {
      return output.split(/\r?\n/).filter(Boolean).map(line => object(JSON.parse(line)));
    } catch {
      throw invalid();
    }
  }

  async mine(signal: AbortSignal, requested = false): Promise<string[]> {
    const [viewer] = await this.query("user", "{login}", signal);
    const login = viewer?.login;
    if (typeof login !== "string" || !/^[\w-]+$/.test(login)) throw invalid();
    const items = await this.query(
      `search/issues?q=is:pr+is:open+${requested ? "review-requested" : "author"}:${login}&sort=updated&per_page=30`,
      ".items[] | {url:.html_url}", signal,
    );
    return [...new Set(items.map(item => parsePull(item.url)))];
  }

  async observe(input: string, signal: AbortSignal): Promise<Observation> {
    const [repo, number] = parsePull(input).split("#");
    const base = `repos/${repo}`;
    const pull = `${base}/pulls/${number}`;
    const [pr] = await this.query(pull, "{sha:.head.sha, state, merged}", signal);
    const sha = pr?.sha;
    if (typeof sha !== "string" || !/^[a-f0-9]{40}$/i.test(sha) || (pr.state !== "open" && pr.state !== "closed")) throw invalid();
    const events: Observation["events"] = [];
    if (pr.state === "closed") return { sha, state: pr.merged === true ? "merged" : "closed", events };

    const read = (path: string, filter: string) => this.query(path + "?per_page=100", filter, signal, true);
    const [checks, statuses, comments, inline, reviews] = await Promise.all([
      read(`${base}/commits/${sha}/check-runs`, ".check_runs[] | {id,conclusion}"),
      read(`${base}/commits/${sha}/statuses`, ".[] | {id,state,context}"),
      read(`${base}/issues/${number}/comments`, ".[] | {id}"),
      read(`${pull}/comments`, ".[] | {id}"),
      read(`${pull}/reviews`, '.[] | select(.state == "CHANGES_REQUESTED" or (.body // "") != "") | {id}'),
    ]);
    for (const check of checks) {
      if (["failure", "timed_out", "action_required", "startup_failure", "stale"].includes(String(check.conclusion))) {
        events.push({ kind: "check", id: eventId(check.id) });
      }
    }
    // GitHub returns commit statuses newest first. A success supersedes any older failure for this context.
    const contexts = new Set<string>();
    for (const item of statuses) {
      if (typeof item.context !== "string") throw invalid();
      if (contexts.has(item.context)) continue;
      contexts.add(item.context);
      if (item.state === "error" || item.state === "failure") events.push({ kind: "status", id: eventId(item.id) });
    }
    for (const [kind, rows] of [["comment", comments], ["inline", inline], ["review", reviews]] as const) {
      for (const row of rows) events.push({ kind, id: eventId(row.id) });
    }
    return { sha, state: "open", events };
  }
}
