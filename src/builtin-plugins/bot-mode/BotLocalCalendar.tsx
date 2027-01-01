import { useState } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useFrontendService } from "@qianji/client";
import { botFeatureEpoch, useBotController, useBotSnapshot } from "./botStore";
import { useEscapeToClose } from "./botUiActions";

export function BotLocalCalendar({ ctx, onBack }: { ctx?: Context; onBack: () => void }) {
  const ctrl = useBotController(ctx);
  const workspace = useFrontendService("workspaceService", ctx);
  const { connectorConfigs, awareness } = useBotSnapshot();
  const config = connectorConfigs.calendar;
  const [path, setPath] = useState(config.localIcsPath);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const active = config.enabled && Boolean(config.localIcsPath);
  const changed = path.trim() !== config.localIcsPath;
  const accountSync = !config.enabled && (connectorConfigs.appPolicies?.calendar?.connected ||
    connectorConfigs.mcpServers?.some((server) => server.id === "preset-mcp-calendar" && server.enabled));
  useEscapeToClose(() => { if (!busy) onBack(); });

  const sync = async () => {
    const localIcsPath = path.trim().replace(/^"(.+)"$/, "$1");
    if (!localIcsPath || busy) return;
    const generation = botFeatureEpoch("calendar");
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const update = !active || changed;
      if (update && !await ctrl.configureBot({ calendar: { localIcsPath, enabled: true } })) {
        setError("保存日历路径失败，请重试。");
        return;
      }
      if (generation !== botFeatureEpoch("calendar")) return;
      const result = await ctrl.testConnector("calendar");
      if (generation !== botFeatureEpoch("calendar")) return;
      if (!result?.ok) {
        const message = result?.message || "同步失败，请检查路径后重试。";
        // Configuration patches merge keys. Explicitly restore the previous
        // sync state even when JSON omitted its empty error or timestamp.
        const previous = { ...config, lastError: config.lastError ?? "", lastSyncAt: config.lastSyncAt ?? 0 };
        if (update && !await ctrl.configureBot({ calendar: previous })) {
          setError(`${message}。无法恢复之前的路径，请核对配置。`);
        } else setError(message);
        return;
      }
      setPath(localIcsPath);
      setFeedback(result.message);
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      const enabled = config.enabled && Boolean(config.icsUrl);
      if (!await ctrl.configureBot({ calendar: { enabled, localIcsPath: "" } })) {
        setError("未能停止同步，请重试。");
        return;
      }
      setPath("");
      setError("");
      setFeedback("已停止同步本地日历，原文件保留在本机。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="qj-conn-detail-wrap" data-testid="local-ics-detail" data-escape-layer>
      <form className="qj-conn-section-card qj-conn-form" data-settings-dirty={changed || undefined} onSubmit={(e) => { e.preventDefault(); void sync(); }}>
        <p className="qj-conn-hint">粘贴 .ics 文件的完整路径，或选择存放日历的文件夹。千机只读取日历，不修改原文件。</p>
        {config.icsUrl && <p className="qj-conn-hint">同步时还会读取已配置的日历订阅。</p>}
        {accountSync && <p className="qj-conn-hint">开启本地日历后会暂停在线账户的日历同步。停止本地同步后恢复。</p>}
        <label className="qj-conn-field">
          <span>日历文件或文件夹</span>
          <input className="qj-conn-input mono" required aria-label="日历文件或文件夹" value={path} disabled={busy}
            onChange={(e) => { setPath(e.target.value); setError(""); setFeedback(""); }} />
        </label>
        <div className="qj-muse-modal-foot">
          {active && <button type="button" className="qj-soft-btn qj-conn-pill-btn" disabled={busy} onClick={() => void disconnect()}>停止本地同步</button>}
          {workspace && <button type="button" className="qj-soft-btn qj-conn-pill-btn" disabled={busy} onClick={async () => {
            try {
              const picked = await workspace.pickFolder({ select: false });
              if (picked) { setPath(picked); setError(""); setFeedback(""); }
            } catch { setError("未能选择文件夹，请直接粘贴路径。"); }
          }}>选择文件夹</button>}
          <button type="submit" className="qj-primary-pill-btn qj-conn-pill-btn" disabled={busy || !path.trim()}>
            {busy ? "同步中…" : active && !changed ? "立即同步" : "保存并同步"}
          </button>
        </div>
        {(error || (active && config.lastError)) && <div className="qj-connector-card-err" role="alert">{error || config.lastError}</div>}
        {feedback && <div className="qj-conn-hint" role="status">{feedback}</div>}
      </form>
      {active && !changed && !busy && !error && !config.lastError && config.lastSyncAt && (
        <section className="qj-conn-section-card" aria-label="今日日程">
          <h3 className="qj-conn-section-title">今日日程 · {Intl.DateTimeFormat().resolvedOptions().timeZone}</h3>
          <div className="qj-conn-hint">上次同步 {new Date(config.lastSyncAt).toLocaleString("zh-CN", { hour12: false })}</div>
          {awareness.todayEvents.length === 0 && <span className="qj-conn-hint">今天没有日程</span>}
          {awareness.todayEvents.map((event) => (
            <div key={`${event.id}-${event.startAt}`}>
              {event.timeRangeLabel} · {event.title}
              {event.conflictWith && <span className="qj-connector-card-err">（与「{event.conflictWith}」冲突）</span>}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
