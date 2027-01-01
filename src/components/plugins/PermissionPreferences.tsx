import { BookOpen, FolderCheck, ShieldCheck, ShieldAlert } from "lucide-react";
import { FeatureToggle, type UpdatePreference } from "./FeatureControls";
import { useId, useState } from "react";
import { useFrontendService, useSessionState } from "@qianji/client";
import { PERMISSION_OPTIONS } from "../../builtin-plugins/core-composer/composerHelpers";
import type { AppSettings } from "../../types";

export function PermissionPreferences({ form, update }: { form: AppSettings; update: UpdatePreference }) {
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
    const Icon = item.value === "read-only" ? BookOpen : item.value === "ask" ? ShieldCheck
      : item.value === "workspace-write" ? FolderCheck : ShieldAlert;
    const description = item.value === "read-only" ? "可以阅读项目文件。修改文件或运行命令前需要切换权限。"
      : item.value === "ask" ? "允许读取项目文件。修改文件或执行命令时按规则征得你的同意。"
      : item.value === "workspace-write" ? "可以修改当前项目的文件。运行命令时仍按规则确认。" : item.description;
    return (
      <label key={item.value} className="qj-access-choice">
        <Icon size={19} aria-hidden />
        <input type="radio" name={group} checked={selected} disabled={locked}
          aria-label={item.label} onChange={() => void choose(item.value)}
          onClick={() => { if (selected) setConfirm(false); }} />
        <span><strong>{item.label}</strong><small>{description}</small></span>
      </label>
    );
  };
  const elevated = PERMISSION_OPTIONS.find(item => item.value === "full-access");
  return (
    <section className="qj-access-preferences settings-layered-section">
      <h2>当前对话和新对话的权限</h2>
      {active.isStreaming && <p role="status">当前任务结束后可以切换权限。</p>}
      <div role="radiogroup" aria-label="对话权限">
        <div className="qj-access-options">{PERMISSION_OPTIONS.filter(item => item !== elevated).map(renderOption)}</div>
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
      <h2>额外确认</h2>
      <div className="qj-access-safeguards">
        <FeatureToggle field="blockWriteOutsideWorkspace" label="拦截项目以外的写入" checked={form.blockWriteOutsideWorkspace}
          onChange={value => update("blockWriteOutsideWorkspace", value)}>
          直接阻止写入项目范围以外的文件。关闭后仍按当前权限判断。
        </FeatureToggle>
        <FeatureToggle field="browserConfirmActions" label="浏览器操作前确认" checked={form.browserConfirmActions}
          onChange={value => update("browserConfirmActions", value)}>
          网页点击、输入或提交表单前，先征得你的同意。
        </FeatureToggle>
      </div>
    </section>
  );
}
