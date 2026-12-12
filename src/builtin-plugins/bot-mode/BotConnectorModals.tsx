/** Credential forms are mounted only by the specific direct connector that owns them. */
import { useState, type FormEvent, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { X } from "lucide-react";
import type { BotEmailPreset } from "@qianji/protocol";
import { useBotController, useBotSnapshot, useBotUiState } from "./botStore";
import { availableConnectors } from "./botConnectorPlugins";
import { useEscapeToClose } from "./botUiActions";

const MAIL_PRESETS: Readonly<Record<BotEmailPreset, { label: string; imapHost: string; imapPort: number; imapTls: boolean; smtpHost: string; smtpPort: number; smtpTls: boolean }>> = {
  qq: { label: "QQ 邮箱 (imap.qq.com)", imapHost: "imap.qq.com", imapPort: 993, imapTls: true, smtpHost: "smtp.qq.com", smtpPort: 465, smtpTls: true },
  "163": { label: "网易 163 邮箱", imapHost: "imap.163.com", imapPort: 993, imapTls: true, smtpHost: "smtp.163.com", smtpPort: 465, smtpTls: true },
  gmail: { label: "Gmail (IMAP 应用密码)", imapHost: "imap.gmail.com", imapPort: 993, imapTls: true, smtpHost: "smtp.gmail.com", smtpPort: 465, smtpTls: true },
  outlook: { label: "Outlook / 365", imapHost: "outlook.office365.com", imapPort: 993, imapTls: true, smtpHost: "smtp.office365.com", smtpPort: 587, smtpTls: false },
  custom: { label: "自定义公司 IMAP/SMTP", imapHost: "", imapPort: 993, imapTls: true, smtpHost: "", smtpPort: 465, smtpTls: true },
};

interface FormProps {
  readonly defaultEmailPreset?: BotEmailPreset;
  readonly ctx?: Context;
  readonly onClose: () => void;
}

function MailForm({ defaultEmailPreset, ctx, onClose }: FormProps) {
  const ui = useBotUiState();
  const ctrl = useBotController(ctx);
  const cfgs = useBotSnapshot().connectorConfigs;
  const [preset, setPreset] = useState<BotEmailPreset>(defaultEmailPreset ?? (cfgs.email.preset === "gmail" || cfgs.email.preset === "outlook" ? "qq" : cfgs.email.preset));
  const [emailAddr, setEmailAddr] = useState(cfgs.email.emailAddress);
  const [emailPass, setEmailPass] = useState("");
  const [imapHost, setImapHost] = useState(cfgs.email.preset === preset && cfgs.email.imapHost || MAIL_PRESETS[preset].imapHost);
  const [smtpHost, setSmtpHost] = useState(cfgs.email.preset === preset && cfgs.email.smtpHost || MAIL_PRESETS[preset].smtpHost);

  const submitImap = async (e: FormEvent) => {
    e.preventDefault();
    const m = MAIL_PRESETS[preset];
    if (!await ctrl.configureBot({
      email: {
        enabled: true,
        preset,
        emailAddress: emailAddr.trim(),
        imapHost: imapHost.trim() || m.imapHost,
        imapPort: m.imapPort,
        imapTls: m.imapTls,
        smtpHost: smtpHost.trim() || m.smtpHost,
        smtpPort: m.smtpPort,
        smtpTls: m.smtpTls,
        ...(emailPass !== "" ? { password: emailPass } : {}),
      },
    })) return;
    setEmailPass("");
    if ((await ctrl.testConnector("email"))?.ok) onClose();
  };
  return (
    <form onSubmit={(e) => void submitImap(e)} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <select
        aria-label="邮箱类型"
        value={preset}
        onChange={(e) => {
          const next = e.target.value as BotEmailPreset;
          setPreset(next);
          setImapHost(MAIL_PRESETS[next].imapHost);
          setSmtpHost(MAIL_PRESETS[next].smtpHost);
        }}
        className="qj-conn-input"
      >
        {Object.entries(MAIL_PRESETS).map(([k, v]) => (
          <option key={k} value={k}>{v.label}</option>
        ))}
      </select>
      <input type="email" required aria-label="邮箱地址" placeholder="you@qq.com" value={emailAddr} onChange={(e) => setEmailAddr(e.target.value)} className="qj-conn-input" />
      <input type="password" autoComplete="off" aria-label="邮箱授权码或密码" placeholder={cfgs.email.hasPassword ? "••••••（已加密保存）" : "16 位邮箱授权码"} value={emailPass} onChange={(e) => setEmailPass(e.target.value)} className="qj-conn-input" />
      {preset === "custom" && (
        <div className="qj-conn-grid-2">
          <input type="text" required placeholder="imap.company.com" value={imapHost} onChange={(e) => setImapHost(e.target.value)} className="qj-conn-input mono" />
          <input type="text" required placeholder="smtp.company.com" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} className="qj-conn-input mono" />
        </div>
      )}
      <div className="qj-muse-modal-foot">
        <button type="button" className="qj-soft-btn qj-conn-pill-btn" onClick={onClose}>取消</button>
        <button type="submit" disabled={ui.serverBusy} className="qj-primary-pill-btn qj-conn-pill-btn">保存并连接</button>
      </div>
    </form>
  );
}

function WebhookForm({ ctx, onClose }: FormProps) {
  const ui = useBotUiState();
  const ctrl = useBotController(ctx);
  const cfgs = useBotSnapshot().connectorConfigs;
  const [whLabel, setWhLabel] = useState(cfgs.customWebhook?.label ?? "Zapier / Webhook");
  const [whUrl, setWhUrl] = useState(cfgs.customWebhook?.endpointUrl ?? "");
  const [whSecret, setWhSecret] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!await ctrl.configureBot({
          customWebhook: { enabled: true, label: whLabel.trim() || "Webhook", endpointUrl: whUrl.trim(), ...(whSecret !== "" ? { bearerToken: whSecret } : {}) },
        })) return;
        setWhSecret("");
        if ((await ctrl.testConnector("custom_webhook"))?.ok) onClose();
      }}
      style={{ display: "flex", flexDirection: "column", gap: 10 }}
    >
      <input type="text" required aria-label="Webhook 名称" placeholder="连接名称" value={whLabel} onChange={(e) => setWhLabel(e.target.value)} className="qj-conn-input" />
      <input type="url" required aria-label="Webhook URL" placeholder="https://hooks.zapier.com/..." value={whUrl} onChange={(e) => setWhUrl(e.target.value)} className="qj-conn-input mono" />
      <input type="password" autoComplete="off" aria-label="Bearer Token" placeholder="Bearer Token（可选）" value={whSecret} onChange={(e) => setWhSecret(e.target.value)} className="qj-conn-input" />
      <div className="qj-muse-modal-foot">
        <button type="button" className="qj-soft-btn qj-conn-pill-btn" onClick={onClose}>取消</button>
        <button type="submit" disabled={ui.serverBusy} className="qj-primary-pill-btn qj-conn-pill-btn">保存并校验</button>
      </div>
    </form>
  );
}

export function BotConnectorModal({ kind, ...props }: FormProps & { kind: "imap" | "webhook" }): ReactElement | null {
  const flags = availableConnectors(useBotSnapshot());
  const available = kind === "imap" ? flags.email : flags.custom_webhook;
  useEscapeToClose(props.onClose, available);
  if (!available) return null;
  return (
    <div className="qj-bot-modal-backdrop" data-escape-layer="" onClick={props.onClose} style={{ zIndex: 380 }}>
      <div className="qj-bot-dialog qj-muse-compact-modal" onClick={(e) => e.stopPropagation()}>
        <div className="qj-muse-modal-head">
          <span className="qj-muse-modal-title">{kind === "imap" ? "配置 IMAP / 授权码邮箱" : "配置 Zapier / Webhook"}</span>
          <button type="button" aria-label="关闭弹窗" className="qj-muse-modal-close" onClick={props.onClose}>
            <X size={16} />
          </button>
        </div>
        {kind === "imap" ? <MailForm {...props} /> : <WebhookForm {...props} />}
      </div>
    </div>
  );
}
