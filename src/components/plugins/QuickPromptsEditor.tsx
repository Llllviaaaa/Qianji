import { useState } from "react";
import { ChevronDown, ChevronUp, GripVertical, Plus } from "lucide-react";
import { SettingsSwitch } from "../settings/settingsPrimitives";
import { PromptDialog, type PromptActions, type PromptEditorState } from "./PromptDialog";
import { customId, promptRows, writePrompt, type Prompt, type PromptConfig } from "./quickPromptRows";

export function QuickPromptsEditor({ value, schema, dirty, ...actions }: PromptActions & {
  value: PromptConfig;
  schema: PromptConfig;
  dirty: boolean;
}) {
  const [editor, select] = useState<PromptEditorState | null>(null);
  const [drag, setDrag] = useState<string>();
  const rows = promptRows(value, schema);
  const create = () => {
    const custom = rows.filter(row => row.custom != null).length;
    const prompt: Prompt = { id: customId(custom), label: "", prompt: "", enabled: true, custom };
    select({ prompt, initial: value, creating: true, pending: dirty });
  };
  const move = (at: number, to: number) => {
    if (at < 0 || to < 0 || to >= rows.length || at === to) return;
    const order = rows.map(row => row.id);
    order.splice(to, 0, ...order.splice(at, 1));
    actions.change({ ...value, promptOrder: order });
  };
  return <fieldset disabled={actions.disabled} className="qj-prompts">
    <header>
      <h2>指令列表</h2>
      <button type="button" className="primary-button" onClick={create}><Plus size={15} />新建指令</button>
    </header>
    {rows.map((row, i) =>
      <div className="qj-prompt-row" key={row.id} data-settings-field={row.toggle}
        onDragOver={event => { if (drag) event.preventDefault(); }}
        onDrop={event => {
          if (!drag) return;
          event.preventDefault();
          move(rows.findIndex(item => item.id === drag), i);
          setDrag(undefined);
        }}>
        <div>
          <button type="button" className="qj-prompt-handle icon-button" draggable={!actions.disabled}
            title="拖动排序，也可以用上下方向键" aria-label={"调整顺序 " + row.label}
            aria-keyshortcuts="ArrowUp ArrowDown" onKeyDown={event => {
              if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
              event.preventDefault();
              move(i, i + (event.key === "ArrowUp" ? -1 : 1));
            }}
            onClick={event => event.currentTarget.focus()}
            onDragStart={event => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", row.label);
              setDrag(row.id);
            }}
            onDragEnd={() => setDrag(undefined)}><GripVertical size={16} /></button>
          <span><strong>{row.label}</strong><small>{row.prompt}</small></span>
          <div className="qj-prompt-arrows">
            <button type="button" className="icon-button" disabled={!i} aria-label={"上移" + row.label}
              onClick={() => move(i, i - 1)}><ChevronUp size={16} /></button>
            <button type="button" className="icon-button" disabled={i === rows.length - 1} aria-label={"下移" + row.label}
              onClick={() => move(i, i + 1)}><ChevronDown size={16} /></button>
          </div>
          <button type="button" className="secondary-button" aria-label={"编辑" + row.label}
            onClick={() => select({ prompt: row, initial: value, creating: false, pending: dirty })}>编辑</button>
          <SettingsSwitch label={row.label} checked={row.enabled}
            onChange={enabled => actions.change(writePrompt(value, { ...row, enabled }))} />
        </div>
      </div>
    )}
    <div className="qj-prompt-row" data-settings-field="sendImmediately">
      <div>
        <span><strong>点击后直接发送</strong><small>关闭时先填入输入框，你可以修改后再发送。</small></span>
        <SettingsSwitch label="点击后直接发送" checked={value.sendImmediately === true}
          onChange={next => actions.change({ ...value, sendImmediately: next })} />
      </div>
    </div>
    {editor && <PromptDialog state={editor} close={() => select(null)} {...actions} />}
  </fieldset>;
}
