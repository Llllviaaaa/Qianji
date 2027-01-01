import { useState } from "react";
import { ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";
import { SettingsSwitch } from "../settings/settingsPrimitives";

type Config = Record<string, unknown>;
interface Prompt { label: string; prompt: string }

const templates = [
  ["showArchitecture", "architecturePrompt", "梳理项目架构"],
  ["showBugHunt", "bugPrompt", "排查潜在缺陷"],
  ["showGitReview", "reviewPrompt", "审查未提交变更"],
] as const;
const text = (s: unknown) => typeof s === "string" ? s : "";

function customRows(value: Config): Prompt[] {
  const first = { label: text(value.customLabel), prompt: text(value.customPrompt) };
  const extra = Array.isArray(value.extraPrompts) ? value.extraPrompts.map(row => ({
    label: text(row?.label), prompt: text(row?.prompt),
  })) : [];
  return first.label || first.prompt || extra.length ? [first, ...extra] : [];
}

export function promptIssue(value: Config) {
  if (value.extraPrompts != null && !Array.isArray(value.extraPrompts)) return "请检查自定义指令列表";
  const labels = new Set<string>();
  for (const row of customRows(value)) {
    if (!row.label.trim()) return "请再填入按钮名称";
    if (!row.prompt.trim()) return "请再填入指令内容";
    if (labels.has(row.label.trim())) return "请给每条指令取不同的名称";
    labels.add(row.label.trim());
  }
}

export function QuickPromptsEditor({ value, schema, disabled, change }: {
  value: Config;
  schema: Config;
  disabled: boolean;
  change: (value: Config) => void;
}) {
  const [edit, select] = useState<string | number | null>(null);
  const items = customRows(value);
  const properties = schema.properties as Record<string, { default?: unknown }> | undefined;
  const update = (rows: Prompt[]) => {
    const [first, ...rest] = rows;
    change({ ...value, customLabel: first?.label ?? "", customPrompt: first?.prompt ?? "", extraPrompts: rest });
  };
  const move = (at: number, delta: number) => {
    const list = items.slice();
    list.splice(at + delta, 0, ...list.splice(at, 1));
    update(list);
    select(null);
  };
  // A blank extra row is local until the first keystroke. It can be dismissed without dirtying settings.
  const creating = edit === items.length;
  const rows = creating ? [...items, { label: "", prompt: "" }] : items;
  return <fieldset disabled={disabled} className="qj-prompts">
    <header>
      <h2>指令列表</h2>
      <button type="button" className="secondary-button" disabled={creating}
        onClick={() => select(items.length)}><Plus size={14} />新建指令</button>
    </header>
    {rows.map(({ label, prompt }, i) => {
      const patch = (delta: Partial<Prompt>) => update(rows.map((item, index) => index === i ? { ...item, ...delta } : item));
      const expanded = edit === i;
      const name = label || "新指令";
      return <div className="qj-prompt-row" key={i} data-editing={expanded || undefined}>
        <div>
          <span><strong>{name}</strong><small>{prompt || "填写一个名称和指令内容。"}</small></span>
          {!expanded && <>
            {items.length > 1 && <>
              <button type="button" className="icon-button" disabled={i === 0} aria-label={"上移" + name}
                onClick={() => move(i, -1)}><ChevronUp size={16} /></button>
              <button type="button" className="icon-button" disabled={i === items.length - 1} aria-label={"下移" + name}
                onClick={() => move(i, 1)}><ChevronDown size={16} /></button>
            </>}
          </>}
          <button type="button" className="secondary-button" aria-expanded={expanded}
            aria-label={(expanded ? "收起" : "编辑") + name} onClick={() => select(expanded ? null : i)}>
            {expanded ? "收起" : "编辑"}
          </button>
        </div>
        {expanded && <div className="qj-prompt-edit">
          <label>按钮名称
            <input autoFocus aria-label="自定义按钮名称" value={label} placeholder="例如，整理本周进展"
              onChange={event => patch({ label: event.target.value })} />
          </label>
          <label>指令内容
            <textarea aria-label="指令内容" value={prompt} rows={3} placeholder="例如，根据本周的提交，整理出已完成的工作和下一步计划。"
              onChange={event => patch({ prompt: event.target.value })} />
          </label>
          <button type="button" className="qj-remove-prompt" onClick={() => {
            if (!creating) update(items.filter((_, index) => index !== i));
            select(null);
          }}><Trash2 size={14} />{creating ? "取消新建" : "移除这条指令"}</button>
        </div>}
      </div>;
    })}
    {templates.map(([toggle, key, label]) => {
      const expanded = edit === key;
      const defaultPrompt = text(properties?.[key]?.default);
      const body = text(value[key]) || defaultPrompt;
      return <div className="qj-prompt-row" key={toggle} data-settings-field={toggle}>
        <div>
          <span><strong>{label}</strong><small>{body}</small></span>
          <button type="button" className="secondary-button" aria-expanded={expanded} aria-label={(expanded ? "收起" : "编辑") + label}
            onClick={() => select(expanded ? null : key)}>{expanded ? "收起" : "编辑"}</button>
          <SettingsSwitch label={label} checked={value[toggle] !== false} onChange={show => change({ ...value, [toggle]: show })} />
        </div>
        {expanded && <div className="qj-prompt-edit">
          <label>指令内容
            <textarea rows={3} value={typeof value[key] === "string" ? text(value[key]) : defaultPrompt}
              placeholder={defaultPrompt} onChange={event => change({ ...value, [key]: event.target.value })} />
          </label>
          <button type="button" className="secondary-button" onClick={() => change({ ...value, [key]: defaultPrompt })}>恢复原文</button>
        </div>}
      </div>;
    })}
    <div className="qj-prompt-row" data-settings-field="sendImmediately">
      <div>
        <span><strong>点击后直接发送</strong><small>关闭时先填入输入框，你可以修改后再发送。</small></span>
        <SettingsSwitch label="点击后直接发送" checked={value.sendImmediately === true}
          onChange={next => change({ ...value, sendImmediately: next })} />
      </div>
    </div>
  </fieldset>;
}
