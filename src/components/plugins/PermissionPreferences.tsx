import { useId, useState } from "react";
import { useFrontendService, useSessionState } from "@qianji/client";
import { PERMISSION_OPTIONS } from "../../builtin-plugins/core-composer/composerHelpers";
import type { AppSettings } from "../../types";

export function PermissionPreferences() {
  const group = useId();
  const sessions = useFrontendService("sessionService");
  const active = useSessionState();
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  if (!active || !sessions) return null;

  const locked = pending || active.isStreaming;
  const choose = async (value: AppSettings["permissionMode"], approved = false) => {
    if (locked) return;
    if (active.permissionMode === value) {
      setConfirm(false);
      return;
    }
    if (value === "full-access" && !approved) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    setPending(true);
    try { await sessions.setPermissionMode(value); } finally { setPending(false); }
  };

  const renderOption = (item: typeof PERMISSION_OPTIONS[number]) => {
    const selected = active.permissionMode === item.value;
    return (
      <label key={item.value} className="qj-access-choice">
        <input type="radio" name={group} checked={selected} disabled={locked}
          aria-label={item.label} onChange={() => void choose(item.value)}
          onClick={() => { if (selected) setConfirm(false); }} />
        <span><strong>{item.label}</strong><small>{item.description}</small></span>
      </label>
    );
  };
  const elevated = PERMISSION_OPTIONS.find(item => item.value === "full-access");
  return (
    <section className="qj-access-preferences settings-layered-section">
      <h2>对话权限</h2>
      <p>{active.isStreaming ? "当前任务结束后可以切换权限。" : "同时用于当前主对话和新对话。侧边对话有独立的权限。"}</p>
      <div role="radiogroup" aria-label="对话权限">
        {PERMISSION_OPTIONS.filter(item => item !== elevated).map(renderOption)}
        {elevated && <details open={active.permissionMode === elevated.value || confirm || undefined}>
          <summary>完全访问</summary>
          {renderOption(elevated)}
          {confirm && <div className="qj-access-confirm" role="alert">
            <span>完全访问会跳过逐项确认。只在你信任的项目中开启。</span>
            <button type="button" className="secondary-button" onClick={() => setConfirm(false)}>保留当前权限</button>
            <button type="button" className="secondary-button" disabled={locked}
              onClick={() => void choose(elevated.value, true)}>确认开启完全访问</button>
          </div>}
        </details>}
      </div>
      <h2>审批选项</h2>
    </section>
  );
}
