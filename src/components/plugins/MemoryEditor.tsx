import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { FolderOpen, UserRound } from "lucide-react";
import { containsSensitivePreference, type MemoryGetResult } from "@qianji/protocol";
import { harnessRuntimes } from "../../lib/harnessRuntime";
import "./memoryEditor.css";

const PAGE_SIZE = 6;

interface Edit {
  index: number;
  text: string;
  remove?: boolean;
}

function replaceLine(source: string, { index, text, remove }: Edit): string {
  // Retain untouched Markdown exactly, including mixed line endings and trailing spaces.
  const lines = source.split(/(\r\n|\n|\r)/);
  if (index >= 0) {
    if (remove) lines.splice(index * 2, 2);
    else lines[index * 2] = text;
    return lines.join("");
  }
  const eol = source.match(/\r\n|\n|\r/)?.[0] ?? "\n";
  return source + (source && !/[\n\r]$/.test(source) ? eol : "") + text + eol;
}

type MemoryTarget = { scope: "project"; cwd: string } | { scope: "user" };
export interface MemoryCommands { add: () => void }

export function MemoryEditor({ ref, ...target }: MemoryTarget & { ref?: Ref<MemoryCommands> }) {
  const root = useRef<HTMLElement>(null);
  const project = target.scope === "project";
  const noProject = project && !target.cwd.trim();
  const title = project ? "项目记忆" : "全局记忆";
  const [source, setSource] = useState<MemoryGetResult>();
  const [busy, setBusy] = useState(false);
  const [needsRead, setNeedsRead] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [edit, setEdit] = useState<Edit>();
  const [notice, setNotice] = useState("");

  const needle = query.trim().toLowerCase();
  const matches = (source?.content ?? "").split(/\r\n|\n|\r/)
    .map((text, index) => ({ text, index }))
    .filter(row => row.text.trim() && row.text.toLowerCase().includes(needle));
  const current = matches.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const changed = edit && source && edit.text.trim() && replaceLine(source.content, edit) !== source.content;
  const sensitive = Boolean(edit && !edit.remove && containsSensitivePreference(edit.text));

  async function read(add = false) {
    setBusy(true);
    setNotice("");
    try {
      const result = await harnessRuntimes.call("memory.get", target);
      if (result.scope !== target.scope || !result.path) throw new Error();
      setSource(result);
      setNeedsRead(false);
      setEdit(add && result.trusted ? { index: -1, text: "" } : undefined);
      setPage(0);
    } catch {
      setNeedsRead(true);
      setNotice("读取失败。请检查连接和文件权限，再重新读取。");
    } finally {
      setBusy(false);
    }
  }

  useImperativeHandle(ref, () => ({
    add() {
      root.current?.scrollIntoView({ block: "nearest" });
      if (busy || noProject) return;
      if (edit) {
        setNotice("请先保存或取消当前编辑。");
        root.current?.querySelector("input")?.focus();
        return;
      }
      void read(true);
    },
  }));

  async function save() {
    if (needsRead || !source?.trusted || !edit || !changed || sensitive) return;
    setBusy(true);
    setNotice("");
    try {
      const latest = await harnessRuntimes.call("memory.get", target);
      if (!latest.trusted || latest.path !== source.path || latest.content !== source.content) {
        setNeedsRead(true);
        setNotice("文件内容或权限已变更。请先复制你的修改，再重新读取核对。");
        return;
      }
      const result = await harnessRuntimes.call("memory.set", {
        ...target,
        content: replaceLine(source.content, edit),
        expectedContent: source.content,
      });
      setSource(result);
      setPage(0);
      setEdit(undefined);
      setNotice(edit.remove ? "已从" + title + "移除这一行。" : "已保存到" + title + "。");
    } catch {
      setNeedsRead(true);
      setNotice("保存未确认，文件可能已变更。请先复制你的修改，再重新读取核对。");
    } finally {
      setBusy(false);
    }
  }

  function start(row: Edit) {
    setNotice("");
    setEdit(row);
  }

  return (
    <section ref={root} className="qj-memory-editor" aria-label={title + "管理"} data-settings-dirty={!!changed || undefined}>
      <div className="qj-memory-heading">
        <span className="qj-service-symbol" data-scope={project ? "project" : "user"}>
          {project ? <FolderOpen size={20} /> : <UserRound size={20} />}
        </span>
        <span><strong>{project ? "项目约定" : "个人偏好"}</strong>
          <small>{project ? (target.cwd.split(/[\\/]/).filter(Boolean).pop() || "打开项目后查看") : "在所有项目中使用"}</small>
        </span>
        <button type="button" className="secondary-button" disabled={busy || noProject}
          onClick={() => void read()}>
          {source ? edit ? "放弃修改并重新读取" : "重新读取" : "查看" + title}
        </button>
        {source?.trusted && !needsRead && !edit && (
          <button type="button" className="secondary-button" disabled={busy} onClick={() => start({ index: -1, text: "" })}>
            新增一条
          </button>
        )}
        {noProject && <span>请先打开项目</span>}
      </div>
      {busy && <span role="status">正在处理…</span>}
      {notice && <span role="status">{notice}</span>}
      {source && (
        <>
          <small>{source.path}</small>
          {!source.trusted && <span>当前项目尚未受信任，记忆仅供查看。可在下方查看信任范围，信任后再点「重新读取」。</span>}
          {edit ? (
            <>
              {edit.remove ? (
                <div className="qj-memory-line">
                  <span>确认从{title}移除第 {edit.index + 1} 行？只会移除这一行，原对话不受影响。{"\n"}{edit.text}</span>
                </div>
              ) : <label>
                {edit.index < 0 ? "新增一行" : "修改第 " + (edit.index + 1) + " 行"}
                <input autoFocus className="plugin-structured-input" value={edit.text} disabled={busy}
                  onChange={event => setEdit({ ...edit, text: event.target.value })} />
              </label>}
              {sensitive && <span role="alert">检测到可能的密钥或密码。请移除敏感内容再保存。</span>}
              <div className="plugin-config-top">
                <button type="button" className="secondary-button" disabled={busy} onClick={() => { setEdit(undefined); setNotice(needsRead ? "请重新读取后再编辑。" : ""); }}>
                  取消
                </button>
                <button type="button" className="primary-button" disabled={busy || needsRead || !changed || sensitive} onClick={() => void save()}>
                  {edit.remove ? "确认移除这一行" : "保存到" + title}
                </button>
              </div>
            </>
          ) : (
            <>
              <input type="search" className="plugin-structured-input" placeholder={"查找" + title} aria-label={"查找" + title}
                value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} />
              <div className="plugin-config-top">
                <span>{matches.length ? "共 " + matches.length + " 行" : needle ? "未找到匹配内容" : "还没有记忆"}</span>
                {matches.length > PAGE_SIZE && (
                  <>
                    <button className="secondary-button" type="button" disabled={!page} onClick={() => setPage(page - 1)}>上一页</button>
                    <span>{page + 1} / {Math.ceil(matches.length / PAGE_SIZE)}</span>
                    <button className="secondary-button" type="button" disabled={(page + 1) * PAGE_SIZE >= matches.length}
                      onClick={() => setPage(page + 1)}>下一页</button>
                  </>
                )}
              </div>
              {current.map(row => (
                <div key={row.index} className="qj-memory-line">
                  <span>{row.text}</span>
                  {source.trusted && !needsRead && (
                    <div className="qj-memory-actions">
                      <button type="button" className="plugin-ghost-btn" disabled={busy}
                        aria-label={"修改第 " + (row.index + 1) + " 行"} onClick={() => start(row)}>修改</button>
                      <button type="button" className="plugin-ghost-btn" disabled={busy}
                        aria-label={"移除第 " + (row.index + 1) + " 行"} onClick={() => start({ ...row, remove: true })}>移除</button>
                    </div>
                  )}
                </div>
              ))}
            </>
          )}
        </>
      )}
    </section>
  );
}
