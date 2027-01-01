import { useId, useState } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Switch } from "@qianji/client-primitives";
import { BotConnectorModal, MailForm } from "./BotConnectorModals";
import { connectorRoute } from "./botConnectorPlugins";
import { useConnectorBack } from "./ConnectorDraft";
import { closeBotConnectorDrilldown } from "./botUiActions";
import { ConnectorBrandIcon } from "./BotConnectorLogos";
import { useBotController, useBotSnapshot, useBotUiState } from "./botStore";
import { resolveBotMailStatus } from "./botMailStatus";

type Props = { readonly ctx?: Context };

function useChannelEditor(channel: "feishu" | "telegram" | "email") {
  const ui = useBotUiState();
  const focused = ui.settingsTab === "connectors" && ui.activeConnectorId === connectorRoute(channel);
  const [expanded, setExpanded] = useState(false);
  const back = useConnectorBack();
  return {
    focused, editing: focused || expanded, busy: ui.serverBusy,
    toggle: () => setExpanded(!expanded),
    back, finish: () => closeBotConnectorDrilldown(ui.connectorOriginTab),
  };
}

function webhookIssue(value: string): string {
  if (!value) return "";
  const invalid = "请粘贴完整的 HTTPS 机器人地址。";
  if (!/^https:\/\//i.test(value) || /\s/.test(value)) return invalid;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash || url.pathname === "/") return invalid;
    if (["open.feishu.cn", "open.larksuite.com"].includes(url.hostname)
      && !/^\/open-apis\/bot\/v2\/hook\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) {
      return "请从群机器人设置中复制完整地址，包含 hook 后面的标识。";
    }
    return "";
  } catch {
    return invalid;
  }
}

export function FeishuChannel({ ctx }: Props) {
  const ctrl = useBotController(ctx);
  const im = useBotSnapshot().connectorConfigs.meetingsIm;
  const { focused, editing, toggle, busy } = useChannelEditor("feishu");
  const [feishuUrl, setFeishuUrl] = useState("");
  const hint = useId();
  const [checked, setChecked] = useState<"saved" | "failed" | null>(null);
  const feishuConnected = im.feishuEnabled && Boolean(im.hasFeishuWebhook);
  const issue = webhookIssue(feishuUrl.trim());

  return (
    <div className="qj-conn-section-card" data-settings-dirty={!!feishuUrl || undefined}>
      <div className="qj-bset-row-top">
        <div className="qj-bset-channel-meta">
          <ConnectorBrandIcon id="feishu" size={36} />
          <div>
            {!focused && <div className="qj-conn-row-name">飞书机器人</div>}
            <div className="qj-conn-row-sub">通过群机器人同步日报。发送前由你批准，不会读取群聊。</div>
            {feishuConnected && <span className="qj-channel-state">已保存地址</span>}
          </div>
        </div>
        {!focused && <button type="button" className="qj-bset-btn soft sm" aria-expanded={editing} onClick={toggle}>
          {editing ? "收起" : feishuConnected ? "管理" : "绑定"}
        </button>}
      </div>
      {editing && (
        <div className="qj-conn-form">
          <label className="qj-conn-field">飞书 Webhook 地址
            <input
              type="password"
              aria-label="飞书 Webhook 地址" aria-describedby={hint}
              aria-invalid={Boolean(issue)} disabled={busy} spellCheck={false}
              autoComplete="off"
              placeholder={im.hasFeishuWebhook ? "已保存，留空保留原值" : "https://open.feishu.cn/open-apis/bot/v2/hook/…"}
              value={feishuUrl}
              onChange={(e) => { setFeishuUrl(e.target.value); setChecked(null); }}
              className="qj-conn-input mono"
            />
            <span id={hint} className="qj-conn-hint" role={issue ? "alert" : undefined}>
              {issue || "在飞书群设置中添加自定义机器人，复制它的 Webhook 地址。"}
            </span>
          </label>
          <p className="qj-channel-feedback" role="status">
            {checked === "failed" ? "校验未完成，请检查配置后重试。"
              : checked === "saved" ? "已检查本机保存的配置。实际投递将在你批准后进行。"
              : "只检查并保存配置，不会发送测试消息。"}
          </p>
          <div className="qj-bset-end-actions">
            <button
              type="button"
              disabled={busy || !!issue || (!im.hasFeishuWebhook && !feishuUrl.trim())}
              data-testid="test-feishu-connector"
              className="qj-bset-btn primary sm"
              onClick={async () => {
                setChecked(null);
                if (!await ctrl.configureBot({
                  meetingsIm: { feishuEnabled: true, ...(feishuUrl.trim() ? { feishuWebhook: feishuUrl.trim() } : {}) },
                })) return;
                setFeishuUrl("");
                setChecked((await ctrl.testConnector("feishu"))?.ok ? "saved" : "failed");
              }}
            >
              保存并校验
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function TelegramChannel({ ctx }: Props) {
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const { focused, editing, toggle, busy } = useChannelEditor("telegram");
  const [tgChatId, setTgChatId] = useState(snapshot.connectorConfigs.meetingsIm.telegramChatId);
  const [tgToken, setTgToken] = useState("");
  const im = snapshot.connectorConfigs.meetingsIm;
  const tgConnected = im.telegramEnabled && Boolean(im.hasTelegramToken);

  return (
    <div className="qj-conn-section-card" data-settings-dirty={!!tgToken || tgChatId !== im.telegramChatId || undefined}>
      <div className="qj-bset-row-top">
        <div className="qj-bset-channel-meta">
          <ConnectorBrandIcon id="telegram" size={36} />
          <div>
            {!focused && <div className="qj-conn-row-name">Telegram Bot</div>}
            <div className="qj-conn-row-sub">
              {im.telegramChatId
                ? `已绑定的会话 ID 为 ${im.telegramChatId}`
                : "在 Telegram 里给分身发任务、接收提醒。"}
            </div>
          </div>
        </div>
        {!focused && <button type="button" className="qj-bset-btn soft sm" aria-expanded={editing} onClick={toggle}>
          {editing ? "收起" : tgConnected ? "管理" : "绑定"}
        </button>}
      </div>
      {editing && (
        <div className="qj-conn-form">
          <label className="qj-conn-field">机器人令牌 (Bot Token)
            <input type="password" autoComplete="off" aria-label="Telegram Bot Token"
              placeholder={im.hasTelegramToken ? "已保存，留空保留原值" : "粘贴 BotFather 提供的令牌"}
              value={tgToken} onChange={e => setTgToken(e.target.value)} className="qj-conn-input" />
            <span className="qj-conn-hint">在 Telegram 中打开 @BotFather，创建机器人后复制令牌。</span>
          </label>
          <label className="qj-conn-field">会话 ID (Chat ID，可选)
            <input aria-label="Telegram Chat ID" placeholder="接收提醒的会话 ID"
              value={tgChatId} onChange={e => setTgChatId(e.target.value)} className="qj-conn-input mono" />
          </label>
          <div className="qj-bset-end-actions">
            <button
              type="button"
              data-testid="test-telegram-connector"
              disabled={busy || (!im.hasTelegramToken && !tgToken.trim())}
              className="qj-bset-btn primary sm"
              onClick={async () => {
                if (!await ctrl.configureBot({
                  meetingsIm: {
                    telegramEnabled: true,
                    telegramChatId: tgChatId.trim(),
                    ...(tgToken.trim() ? { telegramToken: tgToken.trim() } : {}),
                  },
                })) return;
                setTgToken("");
                await ctrl.testConnector("telegram");
              }}
            >
              连接并校验
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function ImapChannel({ ctx }: Props) {
  const snapshot = useBotSnapshot();
  const [emailOpen, setEmailOpen] = useState(false);
  const { focused, finish, back } = useChannelEditor("email");
  const mail = resolveBotMailStatus(snapshot, [], true);
  if (focused) return (
    <div className="qj-conn-section-card">
      <MailForm ctx={ctx} defaultEmailPreset={snapshot.connectorConfigs.email.preset} onClose={finish} onCancel={back} />
    </div>
  );
  return <>
    <button type="button" className="qj-conn-row" onClick={() => setEmailOpen(true)}>
      <ConnectorBrandIcon id="imap_email" size={36} />
      <div className="qj-conn-row-copy">
        <div className="qj-conn-row-name">外部邮箱 · IMAP / SMTP</div>
        <div className="qj-conn-row-sub">{mail.status}</div>
      </div>
      <span className="qj-conn-action-chip">{mail.configured ? "管理" : "配置"}</span>
    </button>
    {emailOpen && <BotConnectorModal kind="imap" ctx={ctx} defaultEmailPreset={snapshot.connectorConfigs.email.preset}
      onClose={() => setEmailOpen(false)} />}
  </>;
}

export function ProcessSensor({ ctx }: Props) {
  const ctrl = useBotController(ctx);
  const snapshot = useBotSnapshot();
  const [procInput, setProcInput] = useState("");
  const addWatchedProcess = () => {
    const trimmed = procInput.trim();
    if (!trimmed) return;
    if (!snapshot.connectorConfigs.processSensor.watchedProcesses.includes(trimmed)) {
      void ctrl.configureBot({
        processSensor: {
          watchedProcesses: [...snapshot.connectorConfigs.processSensor.watchedProcesses, trimmed],
        },
      });
    }
    setProcInput("");
  };
  return (
    <div className="qj-bset-row stack">
      <div className="qj-bset-row-top">
        <div className="qj-bset-row-copy">
          <div className="qj-bset-row-title">
            电脑专注与进程完成感知
            <span className="qj-bset-tag">{snapshot.awareness.busyState}</span>
          </div>
          <div className="qj-bset-row-desc">
            开会或专注时暂停打扰。下方列出的程序运行结束后，分身会提醒你。
          </div>
        </div>
        <Switch
          checked={snapshot.connectorConfigs.processSensor.enabled}
          aria-label="启用电脑专注与进程感知"
          onCheckedChange={(checked) => void ctrl.configureBot({ processSensor: { enabled: checked } })}
        />
      </div>

      <div className="qj-bset-chip-editor">
        {snapshot.connectorConfigs.processSensor.watchedProcesses.map((proc) => (
          <span key={proc} className="qj-connector-chip">
            <span>{proc}</span>
            <button
              type="button"
              aria-label={`移除盯守进程 ${proc}`}
              onClick={() =>
                void ctrl.configureBot({
                  processSensor: {
                    watchedProcesses: snapshot.connectorConfigs.processSensor.watchedProcesses.filter(
                      (p) => p !== proc,
                    ),
                  },
                })
              }
            >
              ×
            </button>
          </span>
        ))}
        <input
          type="text"
          aria-label="添加盯守进程名"
          placeholder="输入进程名（如 cargo / ffmpeg）回车添加"
          value={procInput}
          onChange={(e) => setProcInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addWatchedProcess();
            }
          }}
          className="qj-bset-input mono compact"
        />
        <button type="button" className="qj-bset-btn soft xs" onClick={addWatchedProcess}>
          + 盯守
        </button>
      </div>
    </div>
  );
}
