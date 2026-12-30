/** Credential forms are mounted only by the specific direct connector that owns them. */
import { useLayoutEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Dialog } from "@qianji/client-primitives";
import type { BotEmailPreset } from "@qianji/protocol";
import { useBotController, useBotSnapshot, useBotUiState } from "./botStore";
import { availableConnectors } from "./botConnectorPlugins";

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
  readonly onCancel: () => void;
}

export function MailForm({ defaultEmailPreset, ctx, onClose, onCancel }: FormProps) {
  const ui = useBotUiState();
  const ctrl = useBotController(ctx);
  const cfgs = useBotSnapshot().connectorConfigs;
  const [preset, setPreset] = useState<BotEmailPreset>(defaultEmailPreset ?? cfgs.email.preset);
  const [emailAddr, setEmailAddr] = useState(cfgs.email.emailAddress);
  const [emailPass, setEmailPass] = useState("");
  const [custom, setCustom] = useState(() => ({
    imap: cfgs.email.preset === "custom" ? cfgs.email.imapHost : "",
    smtp: cfgs.email.preset === "custom" ? cfgs.email.smtpHost : "",
  }));
  const customMail = preset === "custom";
  const canReuse = cfgs.email.hasPassword && emailAddr.trim() === cfgs.email.emailAddress &&
    preset === cfgs.email.preset && (!customMail ||
      (custom.imap.trim() === cfgs.email.imapHost && custom.smtp.trim() === cfgs.email.smtpHost));
  const dirty = emailAddr !== cfgs.email.emailAddress || !!emailPass || preset !== cfgs.email.preset ||
    (customMail && (custom.imap !== cfgs.email.imapHost || custom.smtp !== cfgs.email.smtpHost));

  const submitImap = async (e: FormEvent) => {
    e.preventDefault();
    const m = MAIL_PRESETS[preset];
    if (!await ctrl.configureBot({
      email: {
        enabled: true,
        preset,
        emailAddress: emailAddr.trim(),
        imapHost: customMail ? custom.imap.trim() : m.imapHost,
        imapPort: m.imapPort,
        imapTls: m.imapTls,
        smtpHost: customMail ? custom.smtp.trim() : m.smtpHost,
        smtpPort: m.smtpPort,
        smtpTls: m.smtpTls,
        ...(emailPass !== "" ? { password: emailPass } : {}),
      },
    })) return;
    setEmailPass("");
    if ((await ctrl.testConnector("email"))?.ok) onClose();
  };
  return (
    <form onSubmit={(e) => void submitImap(e)} className="qj-conn-form" data-settings-dirty={dirty || undefined}>
      <label className="qj-conn-field">邮箱类型
        <select aria-label="邮箱类型" value={preset} className="qj-conn-input"
          onChange={e => { setPreset(e.target.value as BotEmailPreset); setEmailPass(""); }}>
          {Object.entries(MAIL_PRESETS).map(([key, value]) => (
            <option key={key} value={key}>{value.label}</option>
          ))}
        </select>
      </label>
      <label className="qj-conn-field">邮箱地址
        <input type="email" required aria-label="邮箱地址" placeholder={preset === "qq" ? "you@qq.com" : "you@example.com"}
          value={emailAddr} onChange={e => setEmailAddr(e.target.value)} className="qj-conn-input" />
      </label>
      {customMail && <div className="qj-conn-grid-2">
        <label className="qj-conn-field">收件服务器 (IMAP)
          <input required placeholder="imap.company.com" value={custom.imap}
            onChange={e => setCustom({ ...custom, imap: e.target.value })} className="qj-conn-input mono" />
        </label>
        <label className="qj-conn-field">发件服务器 (SMTP)
          <input required placeholder="smtp.company.com" value={custom.smtp}
            onChange={e => setCustom({ ...custom, smtp: e.target.value })} className="qj-conn-input mono" />
        </label>
      </div>}
      <label className="qj-conn-field">邮箱授权码或密码
        <input type="password" autoComplete="off" aria-label="邮箱授权码或密码" required={!canReuse}
          placeholder={canReuse ? "已保存，留空保留原值" : "输入邮箱服务提供的授权码或应用密码"}
          value={emailPass} onChange={e => setEmailPass(e.target.value)} className="qj-conn-input" />
        <span className="qj-conn-hint">{preset === "qq" || preset === "163"
          ? "先在邮箱设置里开启 IMAP / SMTP 服务，再生成授权码。"
          : "使用邮箱服务商提供的应用密码。公司邮箱请向管理员确认服务器地址。"}</span>
      </label>
      <div className="qj-muse-modal-foot">
        <button type="button" className="qj-soft-btn qj-conn-pill-btn" onClick={onCancel}>取消</button>
        <button type="submit" disabled={ui.serverBusy} className="qj-primary-pill-btn qj-conn-pill-btn">保存并连接</button>
      </div>
    </form>
  );
}

function WebhookForm({ ctx, onClose, onCancel }: FormProps) {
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
      className="qj-conn-form"
      data-settings-dirty={whLabel !== (cfgs.customWebhook?.label ?? "Zapier / Webhook") ||
        whUrl !== (cfgs.customWebhook?.endpointUrl ?? "") || !!whSecret || undefined}
    >
      <label className="qj-conn-field">连接名称
        <input required aria-label="Webhook 名称" placeholder="例如 项目通知" value={whLabel}
          onChange={e => setWhLabel(e.target.value)} className="qj-conn-input" />
      </label>
      <label className="qj-conn-field">接收地址 (URL)
        <input type="url" required aria-label="Webhook URL" placeholder="https://hooks.example.com/..."
          value={whUrl} onChange={e => setWhUrl(e.target.value)} className="qj-conn-input mono" />
      </label>
      <label className="qj-conn-field">访问令牌 (Bearer Token，可选)
        <input type="password" autoComplete="off" aria-label="Bearer Token" placeholder="仅在服务要求时填写"
          value={whSecret} onChange={e => setWhSecret(e.target.value)} className="qj-conn-input" />
      </label>
      <p className="qj-conn-hint">保存时只检查配置。发送请求前，分身仍会请你批准。</p>
      <div className="qj-muse-modal-foot">
        <button type="button" className="qj-soft-btn qj-conn-pill-btn" onClick={onCancel}>取消</button>
        <button type="submit" disabled={ui.serverBusy} className="qj-primary-pill-btn qj-conn-pill-btn">保存并校验</button>
      </div>
    </form>
  );
}

export function BotConnectorModal({ kind, ...props }: Omit<FormProps, "onCancel"> & {
  kind: "imap" | "webhook";
}): ReactElement | null {
  const flags = availableConnectors(useBotSnapshot());
  const available = kind === "imap" ? flags.email : flags.custom_webhook;
  const [discard, setDiscard] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const resume = useRef<HTMLButtonElement>(null);
  const previousControl = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (discard) resume.current?.focus();
    else if (previousControl.current) {
      previousControl.current.focus();
      previousControl.current = null;
    }
  }, [discard]);
  const cancel = () => {
    if (discard) setDiscard(false);
    else if (body.current?.querySelector('[data-settings-dirty="true"]')) {
      const active = document.activeElement;
      previousControl.current = active instanceof HTMLElement && body.current.contains(active)
        ? active : body.current.querySelector("input");
      setDiscard(true);
    } else props.onClose();
  };
  if (!available) return null;
  const Form = kind === "imap" ? MailForm : WebhookForm;
  return (
    <Dialog open containFocus title={kind === "imap" ? "连接外部邮箱" : "配置 Webhook"} className="qj-config-dialog"
      onOpenChange={open => { if (!open) cancel(); }}>
      <div className="qj-config-dialog-scroll" ref={body} hidden={discard}>
        <Form {...props} onCancel={cancel} />
      </div>
      {discard && <div role="group" className="qj-conn-modal-foot" aria-label="放弃未保存的设置？">
        <span>放弃未保存的设置？</span>
        <button ref={resume} type="button" className="qj-bset-btn soft" onClick={() => setDiscard(false)}>继续编辑</button>
        <button type="button" className="qj-bset-btn danger" onClick={props.onClose}>放弃更改</button>
      </div>}
    </Dialog>
  );
}
