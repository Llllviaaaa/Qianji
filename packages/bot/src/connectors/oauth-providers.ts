import type { Mcp } from "@qianji/mcp";
import { formatClock, type BotConnectorsConfig } from "@qianji/protocol";
import type { NativeGitHub, NativeGoogle } from "../native-connector-plugins.ts";
import { checkGitHubOAuthTarget } from "./oauth-profiles.ts";
import { approvedMail, calendarDay, mailbox, type ConnectorObservation, type MountedConnector } from "./connector-provider.ts";

export function githubProvider(github: NativeGitHub): MountedConnector {
  const seen = new Set<string>();
  const guard = (cfg: BotConnectorsConfig) => {
    const auth = cfg.appPolicies?.github?.authKind;
    if (auth === "plugin") throw new Error("请重新连接 GitHub");
    if (auth === "oauth") checkGitHubOAuthTarget(cfg.github?.apiBase);
  };
  return {
    signal: github.signal,
    enabled: ({ github, appPolicies }) => !!github?.enabled && github.watchedRepos.length > 0 &&
      appPolicies?.github?.authKind !== "plugin" && appPolicies?.github?.backgroundSync !== false,
    status: (cfg) => cfg.github,
    async read({ cfg, secrets, signal }) {
      const settings = cfg.github;
      if (!settings) throw new Error("GitHub 配置缺失");
      guard(cfg);
      const result = await github.syncGitHubRepos(settings, secrets.githubToken, signal);
      return {
        message: `GitHub 连接成功：同步到 ${result.totalCount} 条开放 Issue/PR`,
        commit(delta, publish) {
          if (result.discoveredRepos?.length && !settings.watchedRepos.length) settings.watchedRepos = result.discoveredRepos;
          publish(result.items.map((item) => {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              delta.newGitHubItems.push(item);
            }
            return {
              id: item.id, source: "github", sender: `${item.repo} · @${item.author}`,
              subject: `${item.isPullRequest ? "PR" : "Issue"} #${item.number}: ${item.title}`,
              preview: item.url, fullBody: `${item.title}\n${item.url}`, replyTo: `${item.repo}#${item.number}`,
              timeLabel: formatClock(item.updatedAt), unread: true, createdAt: item.updatedAt,
            };
          }));
        },
      };
    },
    send: ({ cfg, secrets, signal }, approval) => {
      guard(cfg);
      return github.dispatchApprovedConnectorAction(approval, cfg, secrets, signal);
    },
  };
}

function connected(
  cfg: BotConnectorsConfig, id: "gmail" | "calendar", nowMs: number, observation: ConnectorObservation,
): ConnectorObservation {
  return {
    message: observation.message,
    commit(delta, publish) {
      cfg.appPolicies ??= {};
      cfg.appPolicies[id] = {
        ...cfg.appPolicies[id],
        policy: cfg.appPolicies[id]?.policy ?? (id === "gmail" ? "low-risk-auto" : "read-only-auto"),
        connected: true, lastSyncAt: nowMs, lastError: undefined,
      };
      observation.commit?.(delta, publish);
    },
  };
}

export function googleProviders(google: NativeGoogle, getMcp: () => Mcp | undefined) {
  const inbox = mailbox("gmail");
  const schedule = calendarDay("google");
  const { oauthStore } = google;
  async function source(id: "gmail" | "calendar", signal: AbortSignal, diagnostic: boolean, useOAuth: boolean) {
    const record = useOAuth ? await oauthStore.load(google.googleOAuthVaultServerId(id)) : undefined;
    signal.throwIfAborted();
    if (record) return "oauth" as const;
    const mcp = getMcp();
    if (mcp?.statuses().some((s) => s.config.id === "preset-mcp-" + id && s.connected)) return mcp;
    if (diagnostic) throw new Error(id === "gmail" ? "请先连接 Gmail 或启用 IMAP 邮箱" : "请先连接 Google 日历或启用 ICS 日历");
    return undefined;
  }
  const gmail: MountedConnector = {
    signal: google.signal,
    enabled: (cfg) => cfg.appPolicies?.gmail?.authKind !== "plugin" && cfg.appPolicies?.gmail?.backgroundSync !== false,
    status: (cfg) => cfg.appPolicies?.gmail,
    async read({ cfg, signal, nowMs, diagnostic, automatic }) {
      if (cfg.appPolicies?.gmail?.authKind === "plugin") throw new Error("请重新连接 Gmail");
      const provider = await source("gmail", signal, diagnostic, !automatic || !!cfg.appPolicies?.gmail?.connected);
      if (!provider) return;
      signal.throwIfAborted();
      const sync = provider === "oauth"
        ? inbox("Gmail 同步成功", "gmail-oauth", await google.syncGmailMessages(oauthStore, { limit: 8, signal }))
        : inbox("Gmail MCP 同步成功", "gmail-mcp", await google.syncGmailViaMcp(provider, "preset-mcp-gmail", 8, signal));
      return connected(cfg, "gmail", nowMs, sync);
    },
    async send({ cfg, signal, verifyAccount }, approval) {
      const input = approvedMail(approval);
      const record = await oauthStore.load(google.googleOAuthVaultServerId("gmail"));
      signal.throwIfAborted();
      if (!record || cfg.email.enabled) throw new Error("原 Gmail 授权不可用，未切换其他邮箱发送");
      if (!verifyAccount) throw new Error("邮件审批未经验证");
      verifyAccount(record);
      await google.sendGmailMessage(oauthStore, input, {
        signal,
        // Check both the initially selected OAuth grant and the actual bearer used
        // for every request, including a retry after token refresh.
        fetchImpl: async (url, init) => {
          const current = await oauthStore.load(google.googleOAuthVaultServerId("gmail"));
          signal.throwIfAborted();
          if (!current || new Headers(init?.headers).get("authorization") !==
            (current.tokenType || "Bearer") + " " + current.accessToken) throw new Error("Gmail 授权已变更，请重新创建草稿");
          verifyAccount(current, true);
          return fetch(url, { ...init, redirect: "error" });
        },
      });
      return `刚刚 · 已通过 Gmail 发送邮件至 ${input.to}`;
    },
  };
  const google_calendar: MountedConnector = {
    signal: google.signal,
    enabled: (cfg) => cfg.appPolicies?.calendar?.authKind !== "plugin" && cfg.appPolicies?.calendar?.backgroundSync !== false,
    status: (cfg) => cfg.appPolicies?.calendar,
    async read({ cfg, signal, nowMs, diagnostic, automatic }) {
      if (cfg.appPolicies?.calendar?.authKind === "plugin") throw new Error("请重新连接 Google 日历");
      const provider = await source("calendar", signal, diagnostic, !automatic || !!cfg.appPolicies?.calendar?.connected);
      if (!provider) return;
      signal.throwIfAborted();
      const lead = cfg.calendar.leadMinutes;
      const sync = provider === "oauth"
        ? schedule("Google 日历", nowMs, await google.syncGoogleCalendarToday(oauthStore, nowMs, lead, { signal }))
        : schedule("Google 日历 MCP ", nowMs, await google.syncCalendarViaMcp(provider, "preset-mcp-calendar", nowMs, lead, signal));
      return connected(cfg, "calendar", nowMs, sync);
    },
  };
  return { gmail, google_calendar };
}
