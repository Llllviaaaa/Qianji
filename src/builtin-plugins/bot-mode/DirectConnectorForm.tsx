import { useState, type FormEvent } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useFrontendService } from "@qianji/client";
import type { BotConnectorPluginKey } from "@qianji/protocol";
import { BotConnectorModal } from "./BotConnectorModals";
import { adapterConfigured } from "./botDirectConnectors";
import { useBotController, useBotSnapshot, useBotUiState } from "./botStore";
import { useEscapeToClose } from "./botUiActions";
import { useConnectorBack } from "./ConnectorDraft";

export function DirectConnectorForm({ adapter, ctx }: {
  readonly adapter: BotConnectorPluginKey; readonly ctx?: Context;
}) {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const workspace = useFrontendService("workspaceService", ctx);
  const { meetingsIm, slack, notion, customWebhook } = snapshot.connectorConfigs;
  const [path, setPath] = useState(meetingsIm.meetingNotesDir);
  const [open, setOpen] = useState(false);
  const configured = adapterConfigured(snapshot, adapter);
  const back = useConnectorBack();
  const [secretValue, setSecretValue] = useState("");
  const [parent, setParent] = useState(notion?.parentPageId ?? "");
  const [channel, setChannel] = useState(slack?.channelLabel ?? "");
  const dirty = !!secretValue || (adapter === "meeting_notes" && path !== meetingsIm.meetingNotesDir) ||
    (adapter === "notion" && parent !== (notion?.parentPageId ?? "")) ||
    (adapter === "slack" && channel !== (slack?.channelLabel ?? ""));
  useEscapeToClose(back, !open);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (adapter === "custom_webhook") return;
    const secret = secretValue.trim();
    const patch = adapter === "notion" ? {
      notion: { enabled: true, parentPageId: parent.trim(), ...(secret ? { token: secret } : {}) },
    } : adapter === "slack" ? {
      slack: { enabled: true, channelLabel: channel.trim(), ...(secret ? { webhookUrl: secret } : {}) },
    } : { meetingsIm: { meetingNotesEnabled: true, meetingNotesDir: path.trim() } };
    if (!await ctrl.configureBot(patch)) return;
    setSecretValue("");
    await ctrl.testConnector(adapter);
  };

  const pause = async () => {
    const patch = adapter === "meeting_notes" ? { meetingsIm: { meetingNotesEnabled: false } }
      : adapter === "custom_webhook" ? { customWebhook: { enabled: false } } : { [adapter]: { enabled: false } };
    await ctrl.configureBot(patch);
  };

  const hasSecret = adapter === "notion" ? notion?.hasToken : slack?.hasWebhookUrl;
  return <div className="qj-conn-detail-wrap" data-testid={"bot-direct-" + adapter} data-escape-layer>
    <form className="qj-conn-section-card qj-conn-form" data-settings-dirty={dirty || undefined} onSubmit={event => void submit(event)}>
      {adapter === "meeting_notes" && <>
        <p className="qj-conn-hint">只选择允许分身读取的纪要目录。保存后会扫描其中的文件。</p>
        <label className="qj-conn-field">会议纪要目录
          <input className="qj-conn-input mono" aria-label="会议纪要目录" required value={path} onChange={event => setPath(event.target.value)} />
        </label>
        {workspace && <button type="button" className="qj-soft-btn qj-conn-pill-btn" disabled={ui.serverBusy}
          onClick={async () => {
            const folder = await workspace.pickFolder({ select: false }).catch(() => null);
            if (folder) setPath(folder);
          }}>选择文件夹</button>}
      </>}
      {adapter === "notion" && <>
        <p className="qj-conn-hint">保存后会读取已向集成开放的页面。此配置与独立 MCP 服务分开管理。</p>
        <label className="qj-conn-field">归档父页面 ID（可选）
          <input name="page" className="qj-conn-input mono" value={parent} onChange={event => setParent(event.target.value)} />
        </label>
      </>}
      {adapter === "slack" && <>
        <p className="qj-conn-hint">填写 Slack 应用生成的 Incoming Webhook。保存时仅检查配置，不发送消息。</p>
        <label className="qj-conn-field">频道标记（可选）
          <input name="label" className="qj-conn-input" value={channel} onChange={event => setChannel(event.target.value)} />
        </label>
      </>}
      {(adapter === "slack" || adapter === "notion") && <label className="qj-conn-field">
        {adapter === "notion" ? "Notion 集成令牌" : "Slack Webhook 地址"}
        <input name="secret" type="password" autoComplete="off" className="qj-conn-input mono" required={!hasSecret}
          value={secretValue} onChange={event => setSecretValue(event.target.value)}
          placeholder={hasSecret ? "已保存，留空保留原值" : "填写后加密保存"} />
      </label>}
      {adapter === "custom_webhook" && <p className="qj-conn-hint">
        {customWebhook?.label || "自定义 Webhook"} · 保存时仅检查配置。每次外发仍需批准。
      </p>}
      <div className="qj-muse-modal-foot">
        {configured && <button type="button" className="qj-soft-btn qj-conn-pill-btn" disabled={ui.serverBusy}
          onClick={() => void pause()}>暂停连接</button>}
        {adapter === "custom_webhook"
          ? <button type="button" className="qj-primary-pill-btn qj-conn-pill-btn" disabled={ui.serverBusy}
              onClick={() => setOpen(true)}>配置 Webhook</button>
          : <button type="submit" className="qj-primary-pill-btn qj-conn-pill-btn"
              disabled={ui.serverBusy || (adapter === "meeting_notes" ? !path.trim() : !hasSecret && !secretValue.trim())}>保存并检查</button>}
      </div>
    </form>
    {open && <BotConnectorModal kind="webhook" ctx={ctx} onClose={() => setOpen(false)} />}
  </div>;
}
