import { useState } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { GitCompare, Pause, Play, RefreshCw } from "lucide-react";
import { callHostRpc, openWorkbenchTab, sendChatPrompt, showToast, useComposerState, useHostRpcQuery } from "@qianji/client";
import { Button, Input } from "@qianji/client-primitives";
import { buildRepairDraft, comparisonUrl, eventTitles, pullUrl, WATCH_RPC, type WatchAction, type WatchRow } from "./shared.ts";

const PANEL = "pr-watch-panel";
const PANEL_CSS = `
.pr-watch { display:flex; flex-direction:column; gap:14px; padding:14px; height:100%; overflow:auto; color:var(--qj-text-primary); font-size:13px; }
.pr-watch form, .pr-watch header, .pr-watch footer { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
.pr-watch input { flex:1; min-width:130px; }
.pr-watch article { display:grid; gap:10px; padding:12px; border:1px solid var(--qj-border-default); border-radius:var(--qj-radius-md); background:var(--qj-bg-surface); overflow-wrap:anywhere; }
.pr-watch small { font-size:12px; color:var(--qj-text-secondary); line-height:1.5; }
.pr-watch summary { cursor:pointer; }
.pr-watch [role=alert] { color:var(--qj-status-danger); overflow-wrap:anywhere; }
.pr-watch .unread { color:var(--qj-brand-primary); }
.pr-watch .event { display:flex; justify-content:space-between; gap:6px; margin-top:8px; }
.pr-watch strong { margin-right:auto; }
`;

function status(row: WatchRow) {
  if (!row.active) return row.state === "merged" ? "已合并" : row.state === "closed" ? "已关闭" : "已暂停";
  if (row.problem) return "同步失败";
  if (!row.checkedAt) return "正在同步";
  return row.failures ? `${row.failures} 项检查失败` : "未发现失败检查";
}

export function PullCard({ row, busy, run }: {
  row: WatchRow; busy: boolean; run: (action: WatchAction, key: string, sha?: string) => void;
}) {
  const composer = useComposerState();
  const unread = row.events.filter(event => !event.read).length;
  const comparison = comparisonUrl(row);
  const [confirm, setConfirm] = useState(false);
  const draft = async () => {
    const text = buildRepairDraft(row);
    const existing = String(composer?.prefill ?? composer?.draft ?? "");
    if (existing.includes(text)) return showToast("修复草稿已在输入框。", "info");
    const ok = await sendChatPrompt(existing ? `${existing}\n\n${text}` : text, { prefillOnly: true });
    showToast(ok ? "已填入当前输入框，请核对仓库后再发送。" : "无法填入当前输入框。", ok ? "success" : "warning");
  };
  return <article>
    <header>
      <strong>{row.key}</strong>
      <Button size="sm" variant="ghost" onClick={() => {
        void navigator.clipboard.writeText(pullUrl(row.key)).then(
          () => showToast("已复制 PR 链接。"), () => showToast("复制失败，请检查剪贴板权限。", "warning"),
        );
      }}>复制链接</Button>
    </header>
    <div>{status(row)} {row.sha && <>· <code>{row.sha.slice(0, 8)}</code></>}</div>
    {row.sha && <header>
      {row.sha === row.readSha ? <small>此版本已读</small> : <>
        {comparison && <>
          <span className="unread">版本已变 · 上次读到 {row.readSha?.slice(0, 8)}</span>
          <Button size="sm" onClick={() => void navigator.clipboard.writeText(comparison).then(
            () => showToast("已复制两个版本的 GitHub 对比链接。"), () => showToast("复制失败，请检查剪贴板权限。", "warning"),
          )}>复制版本对比链接</Button>
        </>}
        <Button size="sm" disabled={busy} onClick={() => run("markVersion", row.key, row.sha)}>在本机标记此版本已读</Button>
      </>}
    </header>}
    {row.problem && <div role="alert">{row.problem}</div>}
    {row.checkedAt > 0 && <small>上次同步 {new Date(row.checkedAt).toLocaleString()}</small>}
    {row.events.length > 0 && <details>
      <summary className={unread ? "unread" : ""}>{unread} 条未读 · 最近 {row.events.length} 条动态</summary>
      {row.events.map(event => <div className="event" key={`${event.kind}:${event.id}:${event.sha}`}>
        <span className={event.read ? "" : "unread"}>{eventTitles[event.kind]} #{event.id}</span>
        <small>{event.sha.slice(0, 8)} · {new Date(event.observedAt).toLocaleDateString()}</small>
      </div>)}
    </details>}
    <footer>
      {row.state === "open" && <Button size="sm" variant="primary" onClick={() => void draft()}>准备修复草稿</Button>}
      {unread > 0 && <Button size="sm" disabled={busy} onClick={() => run("read", row.key)}>全部已读</Button>}
      {row.active && <Button size="sm" disabled={busy} onClick={() => run("refresh", row.key)}><RefreshCw size={13} /> 刷新</Button>}
      <Button size="sm" disabled={busy} onClick={() => run(row.active ? "pause" : "resume", row.key)}>
        {row.active ? <><Pause size={13} /> 暂停</> : <><Play size={13} /> 恢复</>}
      </Button>
      {!row.active && <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
        if (confirm) run("remove", row.key);
        else setConfirm(true);
      }}>{confirm ? "确认移除本地记录" : "移除"}</Button>}
    </footer>
  </article>;
}

export function InboxPanel({ active }: { active: boolean }) {
  const query = useHostRpcQuery<WatchRow[]>(WATCH_RPC.list, {}, { enabled: active, refreshIntervalMs: 10_000 });
  const [input, setInput] = useState("");
  const [found, setFound] = useState<{ label: string; keys: string[] } | null>(null);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const rows = query.data ?? [];
  const run = async (action: WatchAction | "mine" | "requested", key: string, sha?: string) => {
    if (busy) return;
    setBusy(key || action);
    setProblem("");
    try {
      if (action === "mine" || action === "requested") {
        setFound(null);
        setFound({ label: action === "mine" ? "我提交的 PR" : "等我审的 PR（含团队）", keys: await callHostRpc<string[]>(WATCH_RPC[action]) });
      } else {
        await callHostRpc(WATCH_RPC.action, { action, key, sha });
        if (action === "add" && key === input) setInput("");
        await query.refetch();
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "无法读取 PR，请稍后重试。");
    } finally {
      setBusy("");
    }
  };
  return <div className="pr-watch">
    <header>
      <strong>PR 收件箱 · {rows.reduce((sum, row) => sum + row.events.filter(event => !event.read).length, 0)} 未读</strong>
      <Button size="sm" disabled={Boolean(busy)} onClick={() => void run("mine", "")}>查找我的 PR</Button>
      <Button size="sm" disabled={Boolean(busy)} onClick={() => void run("requested", "")}>等我审的 PR</Button>
    </header>
    <form onSubmit={event => { event.preventDefault(); void run("add", input); }}>
      <Input aria-label="GitHub PR 地址" value={input} disabled={Boolean(busy)}
        placeholder="PR 链接或 owner/repo#123" onChange={event => setInput(event.currentTarget.value)} />
      <Button type="submit" size="sm" variant="primary" disabled={Boolean(busy) || !input.trim()}>跟进</Button>
    </form>
    {busy && <small role="status">正在同步…</small>}
    {(problem || query.error) && <div role="alert">{problem || query.error}</div>}
    {found && <details open>
      <summary>{found.label} · 最近更新的 {found.keys.length} 个</summary>
      {found.keys.map(key => <div key={key} className="event">
        <span>{key}</span>
        {rows.some(row => row.key === key) ? <small>已在收件箱</small> :
          <Button size="sm" disabled={Boolean(busy)} onClick={() => void run("add", key)}>跟进</Button>}
      </div>)}
    </details>}
    <small>使用本机已登录的 gh 只读访问 GitHub。千机运行时每 5 分钟检查一次，首次只提醒当前失败项，之后跟进新增讨论。草稿不会自动发送。</small>
    {!rows.length && !query.loading && <article>尚未跟进 PR。粘贴链接，或查找你最近更新的 30 个未关闭 PR。</article>}
    {rows.map(row => <PullCard key={row.key} row={row} busy={Boolean(busy)} run={(action, key, sha) => void run(action, key, sha)} />)}
  </div>;
}

export const name = "pr-watch";
export const inject = ["slots", "menuService", "styles"];
export function apply(ctx: Context) {
  ctx.styles.inject(PANEL_CSS, "pr-watch");
  ctx.slots.register("workbench.panes", {
    id: PANEL, key: PANEL, meta: { label: "PR 收件箱", icon: <GitCompare size={13} /> },
    component: ({ active }) => <InboxPanel active={active} />,
  });
  ctx.menuService.register({
    id: "pr-watch:open", location: "menubar.tools", label: "打开 PR 收件箱",
    onSelect: () => { openWorkbenchTab(PANEL); },
  });
}
export default { name, inject, apply };
