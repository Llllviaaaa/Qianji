/**
 * Native GitHub REST API Tools (`github_list_repos`, `github_list_issues`,
 * `github_get_issue_or_pr`, `github_create_issue`, `github_comment_issue`)
 * registered into `ctx.tools` with `connectorId: "github"` and governed by
 * Bot Mode connector permissions & approval queue.
 */
import type { Tools } from "@qianji/tools";
import type { McpOAuthTokenStore } from "../mcp-oauth-store.ts";
import { githubApiFetch } from "./github-oauth.ts";

function validateOwnerRepo(raw: unknown): string {
  const repo = typeof raw === "string" ? raw.trim() : "";
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    throw new Error("请提供有效的仓库名称（格式为 owner/repo，例如 octocat/hello-world）");
  }
  return repo;
}

async function readJsonOrThrow<T>(res: Response, label: string): Promise<T> {
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`${label}失败：HTTP ${res.status}${detail ? ` ${detail.slice(0, 180)}` : ""}`);
  }
  return (await res.json()) as T;
}

export function registerGitHubConnectorTools(tools: Pick<Tools, "register">, oauthStore: McpOAuthTokenStore): () => void {
  const disposers: Array<() => void> = [];

  disposers.push(
    tools.register({
      name: "github_list_repos",
      description: "列出当前已授权 GitHub 账号最近更新的仓库列表（包含仓库名、描述、默认分支、私有状态与开放 Issue 数）",
      connectorId: "github",
      group: "github_native",
      readOnly: true,
      parameters: {
        type: "object",
        properties: {
          limit: { type: "number", description: "返回仓库数量上限（1-30，默认 10）" },
        },
      },
      async execute(args, { signal }) {
        const limit = typeof args.limit === "number" ? Math.max(1, Math.min(30, Math.floor(args.limit))) : 10;
        const res = await githubApiFetch(oauthStore, `/user/repos?sort=updated&per_page=${limit}`, { signal });
        const list = await readJsonOrThrow<
          Array<{
            full_name?: string;
            description?: string | null;
            private?: boolean;
            default_branch?: string;
            open_issues_count?: number;
            html_url?: string;
            updated_at?: string;
          }>
        >(res, "获取 GitHub 仓库列表");
        const summary = (Array.isArray(list) ? list : []).map((r) => ({
          repo: r.full_name ?? "",
          description: r.description ?? "",
          private: Boolean(r.private),
          defaultBranch: r.default_branch ?? "main",
          openIssues: r.open_issues_count ?? 0,
          url: r.html_url ?? "",
          updatedAt: r.updated_at ?? "",
        }));
        return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }] };
      },
    }),
  );

  disposers.push(
    tools.register({
      name: "github_list_issues",
      description: "列出指定 GitHub 仓库（owner/repo）的 Issue 与 Pull Request 列表",
      connectorId: "github",
      group: "github_native",
      readOnly: true,
      parameters: {
        type: "object",
        required: ["repo"],
        properties: {
          repo: { type: "string", description: "目标仓库名（owner/repo）" },
          state: { type: "string", enum: ["open", "closed", "all"], description: "状态过滤，默认 open" },
          limit: { type: "number", description: "返回条数上限（1-30，默认 15）" },
        },
      },
      async execute(args, { signal }) {
        const repo = validateOwnerRepo(args.repo);
        const state = args.state === "closed" || args.state === "all" ? args.state : "open";
        const limit = typeof args.limit === "number" ? Math.max(1, Math.min(30, Math.floor(args.limit))) : 15;
        const res = await githubApiFetch(oauthStore, `/repos/${repo}/issues?state=${state}&per_page=${limit}`, { signal });
        const list = await readJsonOrThrow<
          Array<{
            number?: number;
            title?: string;
            state?: string;
            user?: { login?: string };
            html_url?: string;
            updated_at?: string;
            pull_request?: unknown;
            labels?: Array<{ name?: string }>;
          }>
        >(res, `获取 ${repo} Issue/PR 列表`);
        const items = (Array.isArray(list) ? list : []).map((it) => ({
          number: it.number ?? 0,
          kind: it.pull_request !== undefined ? "pull_request" : "issue",
          title: it.title ?? "",
          state: it.state ?? state,
          author: it.user?.login ?? "",
          labels: (it.labels ?? []).map((l) => l.name).filter(Boolean),
          url: it.html_url ?? "",
          updatedAt: it.updated_at ?? "",
        }));
        return { content: [{ type: "text", text: JSON.stringify(items, null, 2) }] };
      },
    }),
  );

  disposers.push(
    tools.register({
      name: "github_get_issue_or_pr",
      description: "读取指定 GitHub Issue 或 Pull Request 的完整正文与最近评论",
      connectorId: "github",
      group: "github_native",
      readOnly: true,
      parameters: {
        type: "object",
        required: ["repo", "number"],
        properties: {
          repo: { type: "string", description: "目标仓库名（owner/repo）" },
          number: { type: "number", description: "Issue 或 PR 编号" },
        },
      },
      async execute(args, { signal }) {
        const repo = validateOwnerRepo(args.repo);
        const num = Number(args.number);
        if (!Number.isInteger(num) || num <= 0) throw new Error("请提供有效的 Issue/PR 编号");
        const [issueRes, commentsRes] = await Promise.all([
          githubApiFetch(oauthStore, `/repos/${repo}/issues/${num}`, { signal }),
          githubApiFetch(oauthStore, `/repos/${repo}/issues/${num}/comments?per_page=10`, { signal }),
        ]);
        const issue = await readJsonOrThrow<{
          number?: number;
          title?: string;
          state?: string;
          body?: string | null;
          user?: { login?: string };
          html_url?: string;
          pull_request?: unknown;
        }>(issueRes, `读取 ${repo}#${num}`);
        const comments = commentsRes.ok
          ? ((await commentsRes.json()) as Array<{ user?: { login?: string }; body?: string; created_at?: string }>)
          : [];
        const payload = {
          repo,
          number: issue.number ?? num,
          kind: issue.pull_request !== undefined ? "pull_request" : "issue",
          title: issue.title ?? "",
          state: issue.state ?? "",
          author: issue.user?.login ?? "",
          url: issue.html_url ?? "",
          body: (issue.body ?? "").slice(0, 6000),
          comments: (Array.isArray(comments) ? comments : []).map((c) => ({
            author: c.user?.login ?? "",
            createdAt: c.created_at ?? "",
            body: (c.body ?? "").slice(0, 1500),
          })),
        };
        return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
      },
    }),
  );

  disposers.push(
    tools.register({
      name: "github_create_issue",
      description: "在指定 GitHub 仓库中创建新 Issue（写操作，默认需经用户批准）",
      connectorId: "github",
      group: "github_native",
      readOnly: false,
      parameters: {
        type: "object",
        required: ["repo", "title"],
        properties: {
          repo: { type: "string", description: "目标仓库名（owner/repo）" },
          title: { type: "string", description: "Issue 标题" },
          body: { type: "string", description: "Issue 正文内容（支持 Markdown）" },
        },
      },
      async execute(args, { signal }) {
        const repo = validateOwnerRepo(args.repo);
        const title = typeof args.title === "string" ? args.title.trim() : "";
        if (!title) throw new Error("Issue 标题不能为空");
        const body = typeof args.body === "string" ? args.body : "";
        const res = await githubApiFetch(oauthStore, `/repos/${repo}/issues`, {
          method: "POST", signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, body }),
        });
        const created = await readJsonOrThrow<{ number?: number; html_url?: string }>(res, `在 ${repo} 创建 Issue`);
        return {
          content: [{ type: "text", text: `已在 ${repo} 创建 Issue #${created.number ?? ""}：${created.html_url ?? ""}` }],
        };
      },
    }),
  );

  disposers.push(
    tools.register({
      name: "github_comment_issue",
      description: "向指定 GitHub Issue 或 Pull Request 发表评论（写操作，默认需经用户批准）",
      connectorId: "github",
      group: "github_native",
      readOnly: false,
      parameters: {
        type: "object",
        required: ["repo", "number", "body"],
        properties: {
          repo: { type: "string", description: "目标仓库名（owner/repo）" },
          number: { type: "number", description: "Issue 或 PR 编号" },
          body: { type: "string", description: "评论正文（支持 Markdown）" },
        },
      },
      async execute(args, { signal }) {
        const repo = validateOwnerRepo(args.repo);
        const num = Number(args.number);
        if (!Number.isInteger(num) || num <= 0) throw new Error("请提供有效的 Issue/PR 编号");
        const body = typeof args.body === "string" ? args.body.trim() : "";
        if (!body) throw new Error("评论内容不能为空");
        const res = await githubApiFetch(oauthStore, `/repos/${repo}/issues/${num}/comments`, {
          method: "POST", signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body }),
        });
        const created = await readJsonOrThrow<{ html_url?: string }>(res, `向 ${repo}#${num} 发表评论`);
        return {
          content: [{ type: "text", text: `已向 ${repo}#${num} 发表评论：${created.html_url ?? ""}` }],
        };
      },
    }),
  );

  return () => {
    for (const dispose of disposers) dispose();
  };
}
