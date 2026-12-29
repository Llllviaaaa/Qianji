import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import type { AppSettings, DesktopHookConfig } from "../../types";
import { ConfirmRemoval, FeatureSwitch, FeatureToggle, usePreferenceSave, type UpdatePreference } from "./FeatureControls";
import { HOOK_EVENT_LABELS } from "./pluginHelpers";

interface Props {
  form: AppSettings;
  pluginEnabled: boolean;
  onSyncAppSetting: UpdatePreference;
}

function eventLabel(event: DesktopHookConfig["event"]) {
  return HOOK_EVENT_LABELS.find(item => item.id === event)?.label ?? event;
}

const blank: DesktopHookConfig = {
  id: "", name: "", enabled: true, event: "tool_call", command: "", timeoutSeconds: 15, blocking: false,
};

function ScriptEditor({ initial, onSave, onCancel, running }: {
  initial: DesktopHookConfig;
  onSave: (item: DesktopHookConfig) => void | Promise<boolean>;
  onCancel?: () => void;
  running: boolean;
}) {
  const [draft, setDraft] = useState(initial);
  const persist = usePreferenceSave();
  const [timeout, setTimeoutValue] = useState(String(initial.timeoutSeconds));
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial) || timeout !== String(initial.timeoutSeconds);
  const seconds = Number(timeout);
  const validTimeout = Number.isInteger(seconds) && seconds >= 1 && seconds <= 300;
  const command = draft.command.trim();
  const editing = !!initial.id;
  async function save() {
    if (!command || !validTimeout) return;
    const ok = await persist.save(() => onSave({
      ...draft, command, timeoutSeconds: seconds, blocking: draft.event === "tool_call" && draft.blocking,
      id: initial.id || "hook-" + crypto.randomUUID(), name: draft.name.trim() || eventLabel(draft.event),
    }));
    if (!ok) return;
    setDraft(blank);
    setTimeoutValue(String(blank.timeoutSeconds));
  }

  return (
    <fieldset className="qj-connection-form" disabled={persist.saving} data-settings-dirty={dirty || undefined}>
      <h3>{editing ? "编辑脚本" : "添加脚本"}</h3>
      <div className="qj-field-pair">
        <label className="qj-field">
          <span>触发时机</span>
          <select data-settings-field="hookEvent" value={draft.event} onChange={event => {
            const next = event.target.value as DesktopHookConfig["event"];
            setDraft({ ...draft, event: next, blocking: next === "tool_call" && draft.blocking });
          }}>
            {HOOK_EVENT_LABELS.map(ev => <option key={ev.id} value={ev.id}>{ev.label}</option>)}
          </select>
        </label>
        <label className="qj-field">
          <span>脚本名称 <small>选填</small></span>
          <input value={draft.name} placeholder={eventLabel(draft.event)}
            onChange={event => setDraft({ ...draft, name: event.target.value })} />
        </label>
      </div>
      <label className="qj-field">
        <span>执行命令</span>
        <input data-settings-field="hookCommand" className="mono" value={draft.command} maxLength={8192} spellCheck={false}
          placeholder="例如 npm run lint" onChange={event => setDraft({ ...draft, command: event.target.value })} />
      </label>
      {draft.event === "tool_call" && (
        <label className="qj-option">
          <input type="checkbox" checked={draft.blocking}
            onChange={event => setDraft({ ...draft, blocking: event.target.checked })} />
          命令失败时阻止这次工具调用
        </label>
      )}
      <div className="qj-script-timeout">
        <label className="qj-field">
          <span>最长运行时间（秒）</span>
          <input data-settings-field="hookTimeout" type="number" min={1} max={300} step={1} value={timeout} aria-invalid={!validTimeout}
            onChange={event => setTimeoutValue(event.target.value)} />
          {!validTimeout && <span role="alert">请输入 1 到 300 之间的整数。</span>}
        </label>
      </div>
      {persist.failed && <span role="alert">保存失败，已保留脚本内容，请重试。</span>}
      <div className="qj-form-footer">
        <small>{!running || !draft.enabled
          ? "脚本处于停用状态，保存后不会执行。"
          : "触发时会自动运行。请只使用你了解的命令。"}</small>
        {onCancel ? <button type="button" className="secondary-button" onClick={onCancel}>取消</button>
          : dirty && <button type="button" className="secondary-button" onClick={() => {
            persist.clearFailure();
            setDraft(blank);
            setTimeoutValue(String(blank.timeoutSeconds));
          }}>清空</button>}
        <button type="button" className="primary-button" disabled={!command || !validTimeout || !dirty} onClick={() => void save()}>
          {!editing && <Plus size={14} />}{persist.saving ? "正在保存…" : editing ? "保存修改" : "添加脚本"}
        </button>
      </div>
    </fieldset>
  );
}

export function HooksCapabilityDrawer({ form, onSyncAppSetting, pluginEnabled }: Props) {
  const hooks = form.hooks ?? [];
  const [editing, setEditing] = useState<string>();
  const running = pluginEnabled && form.hooksEnabled;
  const update = async (next: DesktopHookConfig) => {
    const ok = await onSyncAppSetting("hooks", hooks.map(item => item.id === next.id ? next : item));
    if (ok === false) return false;
    setEditing(undefined);
    return true;
  };
  return (
    <div>
      <FeatureToggle field="hooksEnabled" label="自动运行脚本" checked={running} disabled={!pluginEnabled}
        onChange={value => onSyncAppSetting("hooksEnabled", value)}>
        {running ? "下方已开启的脚本会在指定时机执行。" : "已暂停所有脚本。可以先添加脚本，确认无误后再开启。"}
      </FeatureToggle>
      <FeatureToggle field="hooksInheritEnvironment" label="允许脚本读取系统环境变量" checked={form.hooksInheritEnvironment}
        onChange={value => onSyncAppSetting("hooksInheritEnvironment", value)}>
        仅在脚本需要使用本机开发环境时开启。环境变量可能包含密钥。
      </FeatureToggle>
      {hooks.length > 0 && <div className="qj-connection-list">
        <h3>我的脚本</h3>
        {hooks.map(item => {
          const name = item.name || eventLabel(item.event);
          return editing === item.id ? (
            <ScriptEditor key={item.id} initial={item} onSave={update} running={running}
              onCancel={() => setEditing(undefined)} />
          ) : (
            <div key={item.id} className="qj-connection-row">
              <div className="qj-connection-copy">
                <strong>{name}</strong>
                <small>
                  {name !== eventLabel(item.event) && eventLabel(item.event) + " · "}
                  {item.timeoutSeconds} 秒{item.blocking && item.event === "tool_call" && " · 失败时阻止调用"}
                  {(!running || !item.enabled) && " · 已暂停"}
                </small>
                <code>{item.command}</code>
              </div>
              <div className="qj-inline-actions">
                <button type="button" className="icon-button" aria-label={"编辑 " + name} title="编辑"
                  disabled={!!editing} onClick={() => setEditing(item.id)}><Pencil size={15} /></button>
                <ConfirmRemoval name={name} disabled={!!editing}
                  onRemove={() => onSyncAppSetting("hooks", hooks.filter(h => h.id !== item.id))} />
                <FeatureSwitch label={"启用脚本 " + name} checked={item.enabled} disabled={!!editing}
                  onChange={enabled => update({ ...item, enabled })} />
              </div>
            </div>
          );
        })}
      </div>}
      {hooks.length >= 32
        ? <p role="status">最多可添加 32 个脚本。</p>
        : <ScriptEditor initial={blank} running={running}
            onSave={next => onSyncAppSetting("hooks", [...hooks, next])} />}
    </div>
  );
}
