import { useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import type { AppSettings } from "../../types";

export type UpdatePreference = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void | Promise<boolean>;

/** Keep the editor mounted and the draft intact until the desktop confirms the write. */
export function usePreferenceSave() {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function save(run: () => void | Promise<boolean>) {
    if (saving) return false;
    setSaving(true);
    setFailed(false);
    try {
      const ok = (await run()) !== false;
      setFailed(!ok);
      return ok;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { save, saving, failed, clearFailure: () => setFailed(false) };
}

interface SwitchProps {
  label: string;
  field?: keyof AppSettings;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

export function FeatureSwitch({ field, label, checked, disabled, onChange }: SwitchProps) {
  return (
    <button type="button" role="switch" data-settings-field={field} aria-checked={checked} aria-label={label} disabled={disabled}
      className={checked ? "settings-switch on" : "settings-switch"} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

export function FeatureToggle({ children, ...props }: SwitchProps & { children?: ReactNode }) {
  return (
    <div className="plugin-structured-row">
      <div className="plugin-structured-copy">
        <strong>{props.label}</strong>
        {children && <small>{children}</small>}
      </div>
      <div className="plugin-structured-control"><FeatureSwitch {...props} /></div>
    </div>
  );
}

export function ConfirmRemoval({ name, disabled, onRemove, showLabel }: {
  showLabel?: boolean;
  name: string;
  disabled?: boolean;
  onRemove: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  return confirm && !disabled ? (
    <div className="qj-inline-actions" role="group" aria-label={"确认移除 " + name}>
      <button type="button" className="secondary-button" onClick={() => setConfirm(false)}>取消</button>
      <button type="button" className="secondary-button danger" onClick={onRemove}>确认移除</button>
    </div>
  ) : (
    <button type="button" className={showLabel ? "secondary-button danger" : "icon-button danger"} aria-label={"移除 " + name} title="移除"
      disabled={disabled} onClick={() => setConfirm(true)}><Trash2 size={15} />{showLabel && "移除"}</button>
  );
}
