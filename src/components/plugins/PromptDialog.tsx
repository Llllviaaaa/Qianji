import { useEffect, useId, useRef, useState } from "react";
import { RotateCcw, Trash2, X } from "lucide-react";
import { promptIssue, type Prompt, type PromptConfig, writePrompt } from "./quickPromptRows";

export interface PromptEditorState {
  prompt: Prompt;
  initial: PromptConfig;
  creating: boolean;
  pending: boolean;
}

export interface PromptActions {
  change: (value: PromptConfig) => void;
  commit: (value: PromptConfig, done: () => void) => void;
  disabled: boolean;
  error?: string;
  conflict?: boolean;
  stale?: boolean;
  reload: () => void;
  retry: () => void;
}

export function PromptDialog({ state, close, change, commit, disabled, error, conflict, stale, reload, retry }: PromptActions & {
  state: PromptEditorState;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [current, setCurrent] = useState(state.prompt);
  const [confirm, setConfirm] = useState(false);
  const normalized = { ...current, label: current.label.trim(), prompt: current.prompt.trim() };
  const next = writePrompt(state.initial, normalized);
  const issue = !normalized.label ? "请再填入按钮名称" : !normalized.prompt ? "请再填入指令内容" : promptIssue(next);
  const changed = state.prompt !== current;
  const reason = error || (changed && issue);
  const cancel = () => {
    if (disabled) return;
    if (conflict) reload();
    else if (changed) change(state.initial);
    close();
  };
  const submit = () => {
    if (!disabled && !issue && !conflict && !stale) commit(next, close);
  };
  const patch = (delta: Partial<Prompt>) => {
    const updated = { ...current, ...delta };
    setConfirm(false);
    setCurrent(updated);
    change(writePrompt(state.initial, updated));
  };
  useEffect(() => {
    const node = ref.current;
    node?.showModal();
    node?.querySelector("input")?.focus();
    return () => node?.close();
  }, []);
  const immediate = state.initial.sendImmediately === true && current.id !== "summary";
  return (
    <dialog ref={ref} aria-labelledby={id} data-escape-layer data-contain-focus="true" className="qj-prompt-edit"
      onCancel={event => { event.preventDefault(); if (confirm) setConfirm(false); else cancel(); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.ctrlKey || event.metaKey) event.stopPropagation();
        if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === "s" || event.key === "Enter")) {
          event.preventDefault();
          if (!confirm) submit();
        }
      }}>
      <form onSubmit={event => { event.preventDefault(); if (!confirm) submit(); }}>
        <header>
          <h2 id={id}>{state.creating ? "新建指令" : "编辑指令"}</h2>
          <button type="button" className="icon-button" aria-label="关闭" onClick={cancel}><X size={17} /></button>
        </header>
        <label>首页按钮名称
          <input aria-label={current.custom == null ? "首页按钮名称" : "自定义按钮名称"} value={current.label}
            placeholder="例如，整理本周进展" onChange={event => patch({ label: event.target.value })} />
        </label>
        <label>{immediate ? "点击后直接发送的内容" : "填入输入框的内容"}
          <textarea aria-label="指令内容" value={current.prompt} rows={3}
            placeholder="例如，根据本周的提交，整理出已完成的工作和下一步计划。"
            onChange={event => patch({ prompt: event.target.value })} />
        </label>
        <p role={reason ? "alert" : undefined}>
          {reason || (state.pending ? "同时保存列表中其他未保存的更改。"
            : current.id === "summary" ? "选择文件后填入输入框，确认后再发送。"
            : immediate ? "已开启直接发送，点击首页按钮后会立即发送。" : "点击首页按钮后，你仍然可以修改内容。")}
        </p>
        <footer>
          {conflict ? <button type="button" className="secondary-button" onClick={() => { reload(); close(); }}>重新读取</button>
            : stale ? <button type="button" className="secondary-button" onClick={retry}>重试</button>
            : !state.creating && current.custom != null
              ? <button type="button" className="qj-remove-prompt" disabled={disabled} onClick={() => {
                if (!confirm) setConfirm(true);
                else {
                  const remaining = writePrompt(state.initial, state.prompt, true);
                  if (!promptIssue(remaining)) commit(remaining, close);
                }
              }}><Trash2 size={14} />{confirm ? "确认移除" : "移除这条指令"}</button>
              : current.fallback && current.prompt !== current.fallback
                ? <button type="button" className="qj-prompt-restore" onClick={() => patch({ prompt: current.fallback })}>
                  <RotateCcw size={14} />恢复原文
                </button> : null}
          <button type="button" className="secondary-button" onClick={cancel}>取消</button>
          <button type="submit" className="primary-button" disabled={disabled || !!issue || stale || conflict || confirm}>保存</button>
        </footer>
      </form>
    </dialog>
  );
}
