import { useState } from "react";
import { useAppStore } from "@qianji/client";
import { DEFAULT_APP_SETTINGS, type AppSettings } from "@qianji/protocol";
import { useBotRoster } from "./botRoster";

export function BotStartupPreferences() {
  const roster = useBotRoster();
  const bots = (roster ?? []).filter(bot => !bot.archived && bot.loadError === undefined);
  const settings = useAppStore(state => state.settings) ?? DEFAULT_APP_SETTINGS;
  const save = useAppStore(state => state.saveSettings);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const update = async (patch: Pick<AppSettings, "defaultBotId" | "showBotName">) => {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      await save({ ...settings, ...patch });
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  };
  const pinned = settings.defaultBotId ?? "";
  const missing = Boolean(roster && pinned && !bots.some(bot => bot.id === pinned));
  const visible = settings.showBotName !== false;
  return (
    <section className="qj-bset-group qj-bot-startup">
      <h2 className="qj-bset-group-title">新对话</h2>
      <div className="qj-bset-row">
        <div className="qj-bset-row-copy">
          <div className="qj-bset-row-title">默认分身</div>
          <div className="qj-bset-row-desc">{missing ? "原分身不可用，将打开上次使用的分身。" : "打开新窗口时使用。"}</div>
        </div>
        <select className="qj-bset-select" aria-label="默认分身" value={pinned}
          disabled={pending || !roster} onChange={event => void update({ defaultBotId: event.currentTarget.value })}>
          <option value="">上次使用的分身</option>
          {missing && <option value={pinned} disabled>分身不可用</option>}
          {bots.map(bot => <option value={bot.id} key={bot.id}>{bot.displayName}</option>)}
        </select>
      </div>
      <div className="qj-bset-row">
        <div className="qj-bset-row-copy">
          <div className="qj-bset-row-title">显示分身名称</div>
          <div className="qj-bset-row-desc">在分身主对话左上角显示当前分身。</div>
        </div>
        <button type="button" role="switch" className={"settings-switch" + (visible ? " on" : "")} aria-label="显示分身名称"
          aria-checked={visible} disabled={pending} onClick={() => void update({ showBotName: !visible })}><span /></button>
      </div>
      {failed && <p role="alert">没有保存成功，请重试。</p>}
    </section>
  );
}
