import { useState } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Switch } from "@qianji/client-primitives";
import { BotConnectorModal } from "./BotConnectorModals";
import { ConnectorBrandIcon } from "./BotConnectorLogos";
import { useBotController, useBotSnapshot } from "./botStore";
import { resolveBotMailStatus } from "./botMailStatus";

type Props = { readonly ctx?: Context };

export function FeishuChannel({ ctx }: Props) {
  const ctrl = useBotController(ctx);
  const im = useBotSnapshot().connectorConfigs.meetingsIm;
  const [editing, setEditing] = useState(false);
  const [feishuUrl, setFeishuUrl] = useState("");
  const feishuConnected = im.feishuEnabled && Boolean(im.hasFeishuWebhook);

  return (
    <div className="qj-conn-section-card">
      <div className="qj-bset-row-top">
        <div className="qj-bset-channel-meta">
          <ConnectorBrandIcon id="feishu" size={36} />
          <div>
            <div className="qj-conn-row-name">飞书机器人</div>
            <div className="qj-conn-row-sub">通过群机器人同步日报并在「批准」后向团队发送消息</div>
          </div>
        </div>
        <button
          type="button"
          className="qj-bset-btn soft sm"
          onClick={() => setEditing(!editing)}
        >
          {feishuConnected ? "已绑定 · 修改" : "绑定"}
        </button>
      </div>
      {editing && (
        <div className="qj-conn-form-foot">
          <input
            type="password"
            aria-label="飞书 Webhook 地址"
            placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
            value={feishuUrl}
            onChange={(e) => setFeishuUrl(e.target.value)}
            className="qj-conn-input mono"
          />
          <button
            type="button"
            data-testid="test-feishu-connector"
            className="qj-bset-btn primary sm"
            onClick={async () => {
              if (!await ctrl.configureBot({
                meetingsIm: { feishuEnabled: true, ...(feishuUrl !== "" ? { feishuWebhook: feishuUrl } : {}) },
              })) return;
              setFeishuUrl("");
              await ctrl.testConnector("feishu");
            }}
          >
            保存并校验
          </button>
        </div>
      )}
    </div>
  );
}

export function TelegramChannel({ ctx }: Props) {
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const [editing, setEditing] = useState(false);
  const [tgChatId, setTgChatId] = useState(snapshot.connectorConfigs.meetingsIm.telegramChatId);
  const [tgToken, setTgToken] = useState("");
  const im = snapshot.connectorConfigs.meetingsIm;
  const tgConnected = im.telegramEnabled && Boolean(im.hasTelegramToken);

  return (
    <div className="qj-conn-section-card">
      <div className="qj-bset-row-top">
        <div className="qj-bset-channel-meta">
          <ConnectorBrandIcon id="telegram" size={36} />
          <div>
            <div className="qj-conn-row-name">Telegram Bot</div>
            <div className="qj-conn-row-sub">
              {im.telegramChatId
                ? `已绑定 Chat ID: ${im.telegramChatId}`
                : "移动端随时向分身派发任务与接收提醒"}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="qj-bset-btn soft sm"
          onClick={() => setEditing(!editing)}
        >
          {tgConnected ? "已连接 · 管理" : "绑定"}
        </button>
      </div>
      {editing && (
        <div className="qj-bset-stack-sm">
          <div className="qj-conn-grid-2">
            <input
              type="text"
              aria-label="Telegram Chat ID"
              placeholder="Chat ID（可选）"
              value={tgChatId}
              onChange={(e) => setTgChatId(e.target.value)}
              className="qj-conn-input mono"
            />
            <input
              type="password"
              aria-label="Telegram Bot Token"
              placeholder={im.hasTelegramToken ? "••••••（已加密保存）" : "BotFather Bot Token"}
              value={tgToken}
              onChange={(e) => setTgToken(e.target.value)}
              className="qj-conn-input"
            />
          </div>
          <div className="qj-bset-end-actions">
            <button
              type="button"
              data-testid="test-telegram-connector"
              className="qj-bset-btn primary sm"
              onClick={async () => {
                if (!await ctrl.configureBot({
                  meetingsIm: {
                    telegramEnabled: true,
                    telegramChatId: tgChatId.trim(),
                    ...(tgToken !== "" ? { telegramToken: tgToken } : {}),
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
  const mail = resolveBotMailStatus(snapshot, [], true);
  return <>
    <button type="button" className="qj-conn-row" onClick={() => setEmailOpen(true)}>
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
            开会或专注时自动静默，下方盯守的长耗时命令结束后主动通知你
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
