/**
 * Grok & ChatGPT-style Custom MCP Server configuration sheet (`BotCustomMcpSheet.tsx`).
 * Supports OAuth 2.1 auto-discovery/PKCE (Keychain-stored), no-auth, Bearer/Headers, and STDIO.
 */
import { useState, type FormEvent, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { useBotRpcService, useFrontendService } from "@qianji/client";
import { Dialog, Switch } from "@qianji/client-primitives";
import type { McpServerConfig, McpServerStatus } from "@qianji/protocol";
import { reconnectBotMcp, stdioFields } from "./botMcpConnection";
import { useConnectorBack } from "./ConnectorDraft";
import { applyBotActionSnapshot } from "./botUiAtoms";
import { useBotController } from "./botStore";

interface HeaderPair {
  readonly id: string;
  readonly key: string;
  readonly value: string;
}

type LoginMethod = "keep" | "oauth" | "none" | "token";

export function BotCustomMcpSheet({
  ctx,
  existingServer,
  existingStatus,
  onBack,
}: {
  readonly ctx?: Context;
  readonly existingServer?: McpServerConfig;
  readonly existingStatus?: McpServerStatus;
  readonly onBack: () => void;
}): ReactElement {
  const rpcService = useBotRpcService(ctx);
  const navigationService = useFrontendService("navigationService", ctx);
  const ctrl = useBotController(ctx);
  const back = useConnectorBack();
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);

  const [transport, setTransport] = useState<"http" | "stdio">(existingServer?.transport ?? "http");
  // Stored credentials never come back in the editable config. An empty headers object
  // could describe either a public server or one with an existing login.
  const initialAuthType: LoginMethod = existingServer?.transport !== "http" ? "oauth"
    : Object.keys(existingServer.headers ?? {}).length > 0 ? "token" : "keep";
  const [authType, setAuthType] = useState<LoginMethod>(initialAuthType);
  const [name, setName] = useState(existingServer?.name ?? "");
  const [url, setUrl] = useState(existingServer?.url ?? "");
  const [command, setCommand] = useState(existingServer?.command ?? "");
  const [args, setArgs] = useState<string[]>(existingServer?.args ?? []);
  const [serverId] = useState(() => existingServer?.id ?? "bot-mcp-" + Date.now().toString(36));
  const [savedOffline, setSavedOffline] = useState(false);
  const [storedUrl, setStoredUrl] = useState(existingServer?.transport === "http" ? existingServer.url : "");
  const [oauthClientId, setOauthClientId] = useState("");
  const [oauthClientSecret, setOauthClientSecret] = useState("");
  const [bearerToken, setBearerToken] = useState("");
  const [headers, setHeaders] = useState<HeaderPair[]>(() => {
    if (!existingServer?.headers) return [{ id: "h-0", key: "", value: "" }];
    const entries = Object.entries(existingServer.headers).filter(([k]) => k.toLowerCase() !== "authorization");
    return entries.length > 0
      ? entries.map(([key, value], idx) => ({ id: `h-${idx}`, key, value }))
      : [{ id: "h-0", key: "", value: "" }];
  });
  const [trustedReadOnly, setTrustedReadOnly] = useState(existingServer?.trustedReadOnly ?? false);
  const [busy, setBusy] = useState(false);

  const headerDraft = headers.map(({ key, value }) => [key, value]).filter(([key, value]) => key || value);
  const originalHeaders = Object.entries(existingServer?.headers ?? {}).filter(([key]) => key.toLowerCase() !== "authorization");
  const dirty = authType !== initialAuthType || name !== (existingServer?.name ?? "") || url !== (existingServer?.url ?? "") ||
    command !== (existingServer?.command ?? "") || transport !== (existingServer?.transport ?? "http") ||
    JSON.stringify(args) !== JSON.stringify(existingServer?.args ?? []) || !!oauthClientId || !!oauthClientSecret ||
    !!bearerToken || headerDraft.length !== originalHeaders.length ||
    headerDraft.some(([key, value], i) => originalHeaders[i]?.[0] !== key || originalHeaders[i]?.[1] !== value) ||
    trustedReadOnly !== (existingServer?.trustedReadOnly ?? false);
  const tokenMode = transport === "http" && authType === "token";
  const incompleteHeader = tokenMode &&
    headerDraft.some(([key, value]) => !key.trim() || !value.trim());
  const changedUrl = !!storedUrl && storedUrl !== url.trim();
  const needsLoginChoice = transport === "http" && authType === "keep" && changedUrl;
  const reusingHeaders = tokenMode && changedUrl && headerDraft.some(([, value]) =>
    originalHeaders.some(([, original]) => original && value === original));
  const missingToken = tokenMode && !bearerToken.trim() && headerDraft.length === 0 &&
    (!storedUrl || changedUrl || !Object.keys(existingServer?.headers ?? {}).some(key => key.toLowerCase() === "authorization"));
  const clearLogin = !!storedUrl && transport === "http" && (authType === "none" ||
    (authType === "token" && changedUrl && !bearerToken.trim()));
  const canSubmit = !!name.trim() && (transport === "stdio" ? !!command.trim() :
    !!url.trim() && !incompleteHeader && !missingToken && !needsLoginChoice && !reusingHeaders);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit || busy) return;
    if (clearLogin) setConfirmLogout(true);
    else void save();
  };

  const save = async () => {
    const cleanName = name.trim();
    if (!canSubmit || busy) return;
    if (!rpcService) {
      navigationService?.showToast("后台未连接，配置尚未保存", "error");
      return;
    }
    if (transport === "http" && (!/^https?:\/\//i.test(url.trim()) || !URL.canParse(url.trim()))) {
      navigationService?.showToast("请填写以 https:// 或 http:// 开头的服务器地址", "warning");
      return;
    }
    if (transport === "stdio" && command.trim() === "") {
      navigationService?.showToast("请填写本地 STDIO 启动命令", "warning");
      return;
    }

    setBusy(true);
    try {
      const nextHeaders: Record<string, string> = {};
      if (clearLogin) {
        if (!confirmLogout) return;
        await rpcService.call("bot.connector.oauthDisconnect", { serverId });
        setStoredUrl("");
      }
      if (transport === "http" && authType === "oauth" && rpcService) {
        await rpcService.call("bot.connector.oauth", {
          connectorId: serverId,
          serverId,
          name: cleanName,
          mcpUrl: url.trim(),
          trustedReadOnly,
          ...(oauthClientId.trim() ? { clientId: oauthClientId.trim() } : {}),
          ...(oauthClientSecret.trim() ? { clientSecret: oauthClientSecret.trim() } : {}),
        });
      } else if (transport === "http" && authType === "token") {
        for (const pair of headers) {
          const k = pair.key.trim();
          const v = pair.value.trim();
          if (k && v) nextHeaders[k] = v;
        }
        if (bearerToken.trim() !== "" && rpcService) {
          await rpcService.call("bot.connector.oauthSaveBearer", {
            serverId,
            token: bearerToken.trim(),
          });
        } else if (existingServer && existingServer.url === url.trim() && !changedUrl) {
          const previous = Object.entries(existingServer.headers ?? {}).find(([key]) => key.toLowerCase() === "authorization");
          if (previous) nextHeaders.Authorization = previous[1];
        }
      }

      const nextServer: McpServerConfig = {
        id: serverId,
        name: cleanName,
        enabled: true,
        transport,
        ...(transport === "stdio" ? stdioFields(command, args) : { command: "", args: [] }),
        cwd: existingServer?.cwd ?? "",
        env: existingServer?.env ?? {},
        inheritEnvironment: existingServer?.inheritEnvironment ?? true,
        url: transport === "http" ? url.trim() : "",
        headers: nextHeaders,
        trustedReadOnly,
      };

      const saved = await rpcService.call("bot.mcp.save", {
        server: nextServer,
      });
      if (!saved?.snapshot) throw new Error("未收到保存确认，请检查后台连接");
      if (transport === "http") setStoredUrl(url.trim());
      applyBotActionSnapshot(saved.snapshot);
      const connected = await reconnectBotMcp(rpcService, serverId);
      await ctrl.refresh();
      if (!connected) {
        setSavedOffline(true);
        navigationService?.showToast("MCP 配置已保存，连接未成功，请检查服务后重试", "warning");
        return;
      }
      setSavedOffline(false);
      navigationService?.showToast("已保存并连接 MCP 服务「" + cleanName + "」", "info");
      onBack();
    } catch (err) {
      navigationService?.showToast(err instanceof Error ? err.message : "MCP 连接或 OAuth 授权失败", "warning");
    } finally {
      setConfirmLogout(false);
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!existingServer || !rpcService || busy || !confirmRemoval) return;
    setBusy(true);
    const removed = await rpcService.call("bot.mcp.remove", { serverId }).catch(() => null);
    if (!removed?.snapshot) {
      setBusy(false);
      setConfirmRemoval(false);
      navigationService?.showToast("未确认移除 MCP，请检查连接后重试", "error");
      return;
    }
    applyBotActionSnapshot(removed.snapshot);
    await rpcService.call("bot.connector.oauthDisconnect", { serverId }).catch(() => {
      navigationService?.showToast("配置已移除，但未确认授权已解除", "warning");
    });
    await rpcService.call("mcp.reconnect", {}).catch(() => undefined);
    await ctrl.refresh().catch(() => undefined);
    setConfirmRemoval(false);
    setBusy(false);
    navigationService?.showToast(`已移除自定义 MCP「${existingServer.name}」`, "info");
    onBack();
  };

  return (
    <div className="qj-conn-detail-wrap" data-testid="bot-custom-mcp-sheet">
      {confirmLogout && <Dialog open containFocus title="移除原来的登录凭据？"
        onOpenChange={() => { if (!busy) setConfirmLogout(false); }}
        footer={<>
          <button type="button" disabled={busy} className="qj-bset-btn soft" onClick={() => setConfirmLogout(false)}>取消</button>
          <button type="button" disabled={busy} className="qj-bset-btn danger" onClick={() => void save()}>移除并保存</button>
        </>}>
        将先清除这个服务保存的登录信息，再应用新设置。即使连接失败，下次也需要重新登录。
      </Dialog>}
      {existingServer && (
        <div className="qj-bset-row-top">
          <span className="qj-conn-hint">{existingStatus?.connected ? `已连接，可用工具 ${existingStatus.toolCount} 个` : "未连接"}</span>
          <button type="button" className="qj-soft-btn qj-conn-danger-pill" disabled={busy}
            onClick={() => setConfirmRemoval(true)}>移除服务</button>
          {confirmRemoval && <Dialog open containFocus title={`移除「${existingServer.name}」？`}
            onOpenChange={() => { if (!busy) setConfirmRemoval(false); }}
            footer={<>
              <button type="button" className="qj-bset-btn soft" disabled={busy} onClick={() => setConfirmRemoval(false)}>取消</button>
              <button type="button" className="qj-bset-btn danger" disabled={busy} onClick={() => void handleDelete()}>
                {busy ? "正在移除…" : "确认移除"}
              </button>
            </>}>
            分身将无法再使用这个服务的工具。重新使用时需要再次添加并连接。
          </Dialog>}
        </div>
      )}

      <form className="qj-conn-section-card qj-conn-form" data-settings-dirty={(dirty && !savedOffline) || undefined}
        inert={busy} aria-busy={busy}
        onChange={() => setSavedOffline(false)}
        onClickCapture={event => {
          if (event.target instanceof Element && event.target.closest('button[type="button"]')) setSavedOffline(false);
        }}
        onSubmit={handleSubmit}>
        <div className="qj-conn-seg-tabs" role="tablist" aria-label="MCP 传输协议">
          <button type="button" role="tab" aria-selected={transport === "http"} className={`qj-conn-seg-tab${transport === "http" ? " active" : ""}`} onClick={() => setTransport("http")}>
            远程地址
          </button>
          <button type="button" role="tab" aria-selected={transport === "stdio"} className={`qj-conn-seg-tab${transport === "stdio" ? " active" : ""}`} onClick={() => setTransport("stdio")}>
            本地程序
          </button>
        </div>

        <p className="qj-conn-hint">{transport === "http"
          ? "使用服务商提供的 MCP 地址连接，支持 HTTP 和 SSE。"
          : "在这台电脑上启动 MCP 程序。请只运行你信任的程序。"}</p>
        <label className="qj-conn-field">
          <span>服务名称</span>
          <input type="text" required aria-label="自定义 MCP 名称" placeholder="例如：Supabase / Composio / 内部文档" value={name} onChange={(e) => setName(e.target.value)} className="qj-conn-input" />
        </label>

        {transport === "http" ? (
          <>
            <label className="qj-conn-field">
              <span>服务器地址</span>
              <input type="url" required aria-label="MCP 服务器 URL" placeholder="https://mcp.example.com/mcp" value={url} onChange={(e) => setUrl(e.target.value)} className="qj-conn-input mono" />
            </label>
            <label className="qj-conn-field">
              <span>身份验证</span>
              <select aria-label="MCP 身份验证方式" value={authType} onChange={(e) => setAuthType(e.target.value as LoginMethod)} className="qj-conn-input">
                {initialAuthType === "keep" && <option value="keep">沿用当前登录方式</option>}
                <option value="oauth">浏览器登录 (OAuth 2.1)</option>
                <option value="none">无需登录的公开服务</option>
                <option value="token">访问令牌或自定义请求头</option>
              </select>
            </label>
            {needsLoginChoice && <p role="alert">地址已更改，请为新地址选择登录方式。</p>}
            {clearLogin && <p className="qj-conn-hint">保存时会先移除这个服务原有的登录凭据。</p>}
            {authType === "oauth" && (
              <details className="qj-feature-more">
                <summary><ChevronDown size={15} />自定义登录凭据（可选）</summary>
                <p className="qj-conn-hint">只在服务商提供了客户端 ID 和密钥时填写。</p>
                <div className="qj-conn-grid-2">
                  <label className="qj-conn-field">客户端 ID
                    <input aria-label="OAuth Client ID（可选）" value={oauthClientId}
                      onChange={event => setOauthClientId(event.target.value)} className="qj-conn-input mono" />
                  </label>
                  <label className="qj-conn-field">客户端密钥
                    <input type="password" autoComplete="off" aria-label="OAuth Client Secret（可选）"
                      value={oauthClientSecret} onChange={event => setOauthClientSecret(event.target.value)} className="qj-conn-input" />
                  </label>
                </div>
              </details>
            )}
            {authType === "token" && (
              <>
                <label className="qj-conn-field">
                  <span>访问令牌 (Bearer Token)</span>
                  <input type="password" autoComplete="off" aria-label="MCP Bearer Token" placeholder="输入 API Key 或 Token" value={bearerToken} onChange={(e) => setBearerToken(e.target.value)} className="qj-conn-input" />
                </label>
                <div className="qj-conn-field">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span>自定义请求头（可选）</span>
                    <button type="button" className="qj-conn-inline-link" onClick={() => setHeaders((prev) => [...prev, { id: `h-${Date.now()}`, key: "", value: "" }])}>
                      <Plus size={12} /> 添加请求头
                    </button>
                  </div>
                  {headers.map((pair, idx) => (
                    <div key={pair.id} style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 8 }}>
                      <input type="text" aria-label={`请求头键 ${idx + 1}`} placeholder="请求头名称" value={pair.key} onChange={(e) => setHeaders((p) => p.map((x) => (x.id === pair.id ? { ...x, key: e.target.value } : x)))} className="qj-conn-input mono" />
                      <input type="password" autoComplete="off" aria-label={`请求头值 ${idx + 1}`} placeholder="对应的值" value={pair.value} onChange={(e) => setHeaders((p) => p.map((x) => (x.id === pair.id ? { ...x, value: e.target.value } : x)))} className="qj-conn-input" />
                      <button type="button" aria-label={"删除请求头 " + (idx + 1)} disabled={headers.length <= 1} className="qj-soft-btn" style={{ width: 32, height: 34, display: "grid", placeItems: "center" }} onClick={() => setHeaders((p) => p.filter((x) => x.id !== pair.id))}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                  {incompleteHeader && <span role="alert">请同时填写请求头名称和对应的值，或清空这一行。</span>}
                  {missingToken && <span className="qj-conn-hint">请填写访问令牌或请求头。公开服务可选择“无需登录”。</span>}
                  {reusingHeaders && <span role="alert">地址已更改。请移除旧请求头，或填写新地址使用的值。</span>}
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <label className="qj-conn-field">
              <span>程序路径或命令 (STDIO)</span>
              <input type="text" required aria-label="MCP STDIO 程序路径" placeholder="例如 D:/My Programs/mock.exe"
                value={command} onChange={(e) => setCommand(e.target.value)} className="qj-conn-input mono" />
            </label>
            <div className="qj-conn-field">
              <span>启动参数（每行一个，保留空格和引号）</span>
              {args.map((arg, index) => (
                <div key={index} className="qj-bset-inline-controls">
                  <input aria-label={"启动参数 " + (index + 1)} value={arg} className="qj-conn-input mono"
                    onChange={(e) => setArgs(args.map((value, i) => i === index ? e.target.value : value))} />
                  <button type="button" className="qj-soft-btn" aria-label={"删除参数 " + (index + 1)}
                    onClick={() => setArgs(args.filter((_, i) => i !== index))}><Trash2 size={13} /></button>
                </div>
              ))}
              <button type="button" className="qj-soft-btn qj-conn-pill-btn"
                onClick={() => setArgs([...args, ""])}><Plus size={14} /> 添加参数</button>
            </div>
          </>
        )}

        <div className="qj-conn-toggle-row">
          <div>
            <div className="qj-bset-row-title">允许自动读取</div>
            <p className="qj-conn-hint">搜索和读取时不再询问，修改内容前仍需你批准。</p>
          </div>
          <Switch checked={trustedReadOnly} onCheckedChange={setTrustedReadOnly} aria-label="允许自动读取" />
        </div>

        {savedOffline && <div role="alert" className="qj-connector-card-err">配置已保存，连接未成功。请检查服务地址或程序路径后重试。</div>}
        <div className="qj-muse-modal-foot">
          <button type="button" disabled={busy} className="qj-soft-btn qj-conn-pill-btn" onClick={back}>取消</button>
          <button type="submit" disabled={busy || !canSubmit} className="qj-primary-pill-btn qj-conn-pill-btn">
            {busy ? "正在连接…" : savedOffline ? "保存并重试连接" : authType === "oauth" && transport === "http" ? "登录并连接" : existingServer ? "保存并连接" : "添加并连接"}
          </button>
        </div>
      </form>
    </div>
  );
}
