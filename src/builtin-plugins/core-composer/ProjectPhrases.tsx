import { useMemo, useRef, useState } from "react";
import { NotebookPen, Plus, Trash2 } from "lucide-react";
import { showToast, useFrontendService, useSessionState } from "@qianji/client";
import {
  containsSensitivePreference, localPathKey, redactSensitiveText, sameLocalPath, splitAttachedFiles, splitMessageHeaders,
} from "@qianji/protocol";
import { useDismissComposerMenu } from "./useDismissComposerMenu";
import { repeatedRequest } from "./phraseSuggestion";
import "./projectPhrases.css";

function textOnly(draft: string) {
  return splitMessageHeaders(splitAttachedFiles(draft.trim()).text).text.trim();
}

function read(key: string, quiet = false): string[] | null {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (Array.isArray(saved) && saved.every(item => typeof item === "string" && item.length > 0
      && redactSensitiveText(item) === item && textOnly(item) === item)) return saved;
  } catch { /* Preserve the stored value if it cannot be read. */ }
  if (!quiet) showToast("暂时无法读取常用写法，原内容未改动", "warning");
  return null;
}

export function ProjectPhrases({ cwd, sessionFile, draft }: { cwd: string; sessionFile: string; draft: string }) {
  const composer = useFrontendService("composerService");
  const sessions = useFrontendService("sessionService");
  const session = useSessionState();
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [entries, setEntries] = useState<string[] | null>(null);
  const [remove, setRemove] = useState<string | null>(null);
  const key = "qianji:project-phrases:v1:" + localPathKey(cwd);
  const text = entries ? textOnly(draft) : "";
  const muteKey = "qianji:mute-phrase-hints:v1:" + sessionFile;
  const [muted, setMuted] = useState(() => {
    try { return window.sessionStorage.getItem(muteKey) === "1"; } catch { return false; }
  });
  const messages = !muted && session?.sessionFile === sessionFile && sameLocalPath(session.cwd, cwd)
    && !session.isStreaming && session.connection !== "starting" ? session.messages : undefined;
  const candidate = useMemo(() => repeatedRequest(messages), [messages]);
  const suggestion = useMemo(() => {
    if (!candidate) return null;
    const saved = entries ?? read(key, true);
    return saved && !saved.includes(candidate) ? candidate : null;
  }, [candidate, entries, key]);

  function close() {
    setEntries(null);
    setRemove(null);
    trigger.current?.focus();
  }
  useDismissComposerMenu(entries !== null, wrapper, close);

  function apply(action: "save" | "suggest" | "insert" | "remove", entry = "") {
    const active = sessions?.getSnapshot();
    if (!composer || !active || active.sessionFile !== sessionFile || !sameLocalPath(active.cwd, cwd)) {
      close();
      return;
    }
    const state = composer.getSnapshot();
    if (action !== "remove" && (state.sending || state.pendingAttachmentReads || state.prefill !== null
      || active.connection === "starting" || state.draft !== draft)) {
      showToast("输入框内容已变化，请检查后重试", "warning");
      return;
    }
    // Read again before changing the list so another window's edits survive.
    const latest = read(key);
    if (!latest) return;
    const saving = action === "save" || action === "suggest";
    if (!saving && !latest.includes(entry)) {
      setEntries(latest);
      setRemove(null);
      showToast("这条写法已移除", "info");
      return;
    }
    if (action === "insert") {
      const duplicate = text === entry || draft.trimEnd().endsWith("\n\n" + entry);
      if (!duplicate) composer.setDraft(draft ? draft + "\n\n" + entry : entry, state.sessionKey);
      close();
      composer.focusInput(state.sessionKey);
      if (duplicate) showToast("这条写法已在输入框里");
      return;
    }
    const value = action === "suggest" ? suggestion : text;
    if (saving) {
      if (!value) return;
      if (action === "suggest" && (active.isStreaming || repeatedRequest(active.messages) !== value)) {
        showToast("对话已更新，请重新查看建议", "warning");
        return;
      }
      // A pasted quote may have no body, or a file list may be followed by
      // more typing. In those cases the normal envelope parser leaves it in place.
      if (textOnly(value) !== value || /^[^\S\r\n]*(?:>|附加的本地文件[：:]|\[已关联连接器上下文[：:])/m.test(value)) {
        showToast("请先移除引用、附件清单或连接器信息，再保存常用写法", "warning");
        return;
      }
      if (containsSensitivePreference(value)) {
        showToast("检测到可能的密钥，未存入常用写法", "warning");
        return;
      }
      if (latest.includes(value)) {
        setEntries(latest);
        showToast("这条写法已保存");
        return;
      }
    }
    const next = saving && value ? [value, ...latest] : latest.filter(item => item !== entry);
    try {
      if (next.length) window.localStorage.setItem(key, JSON.stringify(next));
      else window.localStorage.removeItem(key);
    } catch {
      showToast("无法修改本机常用写法，请检查存储空间和权限", "warning");
      return;
    }
    setRemove(null);
    setEntries(next);
    if (action === "suggest") trigger.current?.focus();
    showToast(saving ? "已存为当前项目的常用写法" : "已删除常用写法", "success");
  }

  return (
    <div ref={wrapper} className="qj-phrases" onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
        setEntries(null);
        setRemove(null);
      }
    }}>
      <button type="button" ref={trigger} className="chip" aria-label="常用写法"
        title={suggestion ? "这条要求已用过多次，可存为常用写法" : "当前项目的常用写法"}
        aria-description={suggestion ? "有一条常用写法建议" : undefined}
        aria-expanded={entries !== null} onClick={() => entries ? close() : setEntries(read(key))}>
        <NotebookPen size={15} /><span>常用写法</span>
        {suggestion && <i className="qj-phrase-dot" aria-hidden="true" />}
      </button>
      {entries && (
        <section className="qj-phrase-panel" aria-label="当前项目的常用写法">
          <strong>常用写法</strong>
          <p>点选写法追加到草稿。仅保存本项目的文字，附件和引用除外。本机明文保留至删除，请勿添加隐私。</p>
          {suggestion && (
            <div className="qj-phrase-suggestion">
              <p>这条要求在当前对话中用过至少 3 次</p>
              <p>{suggestion}</p>
              <div>
                <button type="button" onClick={() => apply("suggest")}>存为常用写法</button>
                <button type="button" onClick={() => {
                  setMuted(true);
                  try { window.sessionStorage.setItem(muteKey, "1"); } catch { /* Still muted until unmount. */ }
                  trigger.current?.focus();
                }}>本对话不再提示</button>
              </div>
            </div>
          )}
          <button type="button" disabled={!text} onClick={() => apply("save")}>
            <Plus size={15} />{text ? "保存输入框文字" : "先在输入框写下常用要求"}
          </button>
          {entries.map((entry, i) => (
            <div className="qj-phrase-row" key={entry}>
              <button type="button" onClick={() => apply("insert", entry)}>
                <span>{entry}</span>
              </button>
              {remove === entry ? (
                <>
                  <button type="button" onClick={() => setRemove(null)}>取消</button>
                  <button type="button" onClick={() => apply("remove", entry)}>确认删除</button>
                </>
              ) : (
                <button type="button" title="删除写法" aria-label={`删除第 ${i + 1} 条写法`} onClick={() => setRemove(entry)}>
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
