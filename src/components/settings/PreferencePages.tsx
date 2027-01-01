import { useState } from "react";
import { Bell, RotateCcw, Search, X } from "lucide-react";
import { SettingsTools } from "./SettingsTools";
import type { AppSettings } from "../../types";
import { DEFAULTS, Row, Section, SettingsSelect, SettingsSwitch, ShortcutRecorder, type Update } from "./settingsPrimitives";

interface Preferences {
  form: AppSettings;
  update: Update;
}

const actions = [
  ["shortcutNewChat", "新建对话"],
  ["shortcutSettings", "打开设置"],
  ["shortcutToggleSidebar", "展开或收起侧栏"],
  ["shortcutTerminal", "打开或收起终端"],
  ["shortcutChanges", "查看改动"],
  ["shortcutToggleShellMode", "切换对话和分身"],
] as const;

const fixed = [
  ["搜索对话和项目", "Ctrl+K"], ["查找项目文件", "Ctrl+P"],
  ["在设置中搜索", "Ctrl+F"], ["关闭面板或返回", "Esc"],
] as const;

const normalize = (s: string) => s.toLowerCase().replace(/[+\s]/g, "");

export function ShortcutsPage({ form, update }: Preferences) {
  const [query, search] = useState("");
  const [error, warn] = useState("");
  const matches = (label: string, keys: string) => normalize(label + keys).includes(normalize(query));
  const visible = actions.filter(([key, title]) => matches(title, form[key] || DEFAULTS[key]));
  const other = fixed.filter(([title, keys]) => matches(title, keys));
  const modified = actions.filter(([key]) => form[key] && form[key] !== DEFAULTS[key]);
  return <section className="qj-shortcuts">
    <div className="qj-options-toolbar">
      <label className="qj-search-field">
        <Search size={16} />
        <input type="search" value={query} aria-label="搜索操作或按键" placeholder="搜索操作或按键"
          onChange={event => search(event.target.value)} />
      </label>
      <SettingsTools><button type="button" className="secondary-button" disabled={!modified.length} onClick={() => {
        warn("");
        modified.forEach(([key]) => update(key, DEFAULTS[key]));
      }}><RotateCcw size={15} />恢复默认</button></SettingsTools>
    </div>
    {error && <p className="qj-settings-warning" role="alert">{error}</p>}
    <div className="qj-shortcuts-head"><span>操作</span><span>快捷键</span></div>
    <div className="settings-soft-card">
      {visible.map(([key, title]) => <Row title={title} key={key}>
        <ShortcutRecorder label={title + "快捷键"} value={form[key]} defaultValue={DEFAULTS[key]} onChange={next => {
          const same = (value: string) => normalize(value) === normalize(next);
          const conflict = actions.find(([otherKey]) => otherKey !== key && same(form[otherKey] || DEFAULTS[otherKey]))?.[1]
            ?? fixed.find(([, keys]) => same(keys))?.[0];
          warn(conflict ? `${next} 已用于「${conflict}」，请换一组按键。` : "");
          if (!conflict) update(key, next);
        }} />
      </Row>)}
      {other.map(([title, keys]) => <Row key={keys} title={title}><span className="qj-shortcut-fixed" title="固定快捷键">{keys.split("+").map(k => <kbd key={k}>{k}</kbd>)}</span></Row>)}
    </div>
    {!visible.length && !other.length && <p role="status">没有找到这个操作或按键。</p>}
  </section>;
}

export function NotificationsPage({ form, update }: Preferences) {
  const [preview, show] = useState(false);
  return <>
    <Section title="桌面通知">
      <Row title="允许桌面通知" description="有任务完成或需要你确认时，通过系统通知提醒你。">
        <SettingsSwitch label="允许桌面通知" checked={form.notificationsEnabled}
          onChange={value => update("notificationsEnabled", value)} />
      </Row>
      {form.notificationsEnabled && <>
        <Row title="通知内容" description="隐藏任务名称时，桌面通知只显示状态。">
          <SettingsSelect label="通知内容" value={form.notifyShowTaskName ? "name" : "status"}
            options={[{ value: "status", label: "仅显示状态" }, { value: "name", label: "任务名称和状态" }]}
            onChange={value => update("notifyShowTaskName", value === "name")} />
        </Row>
        <Row title="提示音" description="仅在需要你确认操作时播放，受系统通知设置影响。">
          <SettingsSwitch label="提示音" checked={form.notifyApprovalSound === true}
            onChange={value => update("notifyApprovalSound", value)} />
        </Row>
      </>}
    </Section>
    {form.notificationsEnabled && <Section title="何时提醒我">
      <Row title="需要我确认" description="例如，千机需要你授权执行一条命令。">
        <SettingsSwitch label="需要我确认" checked={form.notifyOnApproval}
          onChange={value => update("notifyOnApproval", value)} />
      </Row>
      <Row title="任务已完成" description="任务成功结束后通知你查看结果。">
        <SettingsSwitch label="任务已完成" checked={form.notifyOnCompletion}
          onChange={value => update("notifyOnCompletion", value)} />
      </Row>
      <Row title="任务中断" description="连接失败、任务停止或遇到错误时通知我。">
        <SettingsSwitch label="任务中断" checked={form.notifyOnInterrupt ?? form.notifyOnCompletion}
          onChange={value => update("notifyOnInterrupt", value)} />
      </Row>
    </Section>}
    <div className="qj-notice-preview">
      <span><Bell size={17} />查看一条示例通知</span>
      <button type="button" className="secondary-button" aria-expanded={preview}
        onClick={() => show(!preview)}>预览通知</button>
      {preview && <div role="status">
        <span className="dsh-claude-brand-mark" aria-hidden />
        <span><strong>千机 · 示例</strong>{!form.notifyOnApproval && form.notifyShowTaskName && "整理项目 · "}{form.notifyOnApproval ? "有一项操作需要你确认" : "任务已完成，点击查看结果"}</span>
        <button type="button" aria-label="关闭示例" onClick={() => show(false)}><X size={15} /></button>
      </div>}
    </div>
    {form.notificationsEnabled && <Row title="仅在后台时提醒" description="正在使用千机时，减少额外的弹窗。">
      <SettingsSwitch label="仅在后台时提醒" checked={form.notifyOnlyWhenUnfocused}
        onChange={value => update("notifyOnlyWhenUnfocused", value)} />
    </Row>}
  </>;
}
