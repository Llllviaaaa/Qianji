import type { Context } from "@deepseek-ai/cordis";
import { useState } from "react";
import { GitBranch, X } from "lucide-react";
import { openPluginPage, useHostRpcQuery } from "@qianji/client";
import type { Comparison, Delta, Side } from "./shared.ts";
import "./style.css";

export const name = "worktree-compare";
export const inject = ["slots", "composerService"];

function Summary({ label, side }: { label: string; side: Side }) {
  const { cost, turns, input, output, checks } = side.metrics;
  return <article>
    <h3>{label} · {side.branch}</h3>
    <code>{side.head.slice(0, 10)} · {side.commits} 次提交</code>
    <p>{side.cwd}</p>
    <b>{side.count} 个文件 · +{side.added} −{side.removed}</b>
    <p>其中 {side.untracked} 个未跟踪</p>
    <hr />
    <p>{turns} 轮回复 · 输入 {input.toLocaleString()} / 输出 {output.toLocaleString()} token</p>
    <p>估算费用 {cost === null ? "未知" : "$" + cost.toFixed(5)}</p>
    {checks.length ? checks.map((check, i) => <div key={i}>
      {new Date(check.ts).toLocaleTimeString()} · {check.type} ·
      {check.result === "error" ? " 工具报错" : check.result === "ok" ? " 工具正常返回" : " 未见结果"}
    </div>) : <small>没有识别到检查命令</small>}
  </article>;
}

function Numbers({ delta }: { delta?: Delta }) {
  if (!delta) return <>—</>;
  if (delta.kind === "untracked") return <>未跟踪</>;
  if (delta.kind === "binary") return <>二进制</>;
  return <>+{delta.added} −{delta.removed}</>;
}

function Stats({ data }: { data: Comparison }) {
  const [commonOnly, setCommon] = useState(false);
  return <>
    <p>共同基线 <code>{data.ancestor.slice(0, 10)}</code> · 读取于 {new Date(data.at).toLocaleString()}</p>
    <div className="wc-sides">
      <Summary label="原方案" side={data.source} />
      <Summary label="分叉方案" side={data.fork} />
    </div>
    <p>用量与最近 5 次检查命令取自分叉后两边的主对话，始于 {new Date(data.createdAt).toLocaleString()}。不计子代理。命令记录只表示工具返回状态，不能证明当前文件通过测试。</p>
    <header>
      <h3>{data.total} 个变动路径</h3>
      <label><input type="checkbox" checked={commonOnly} onChange={e => setCommon(e.target.checked)} /> 仅看两边都改过的 {data.common} 个</label>
    </header>
    <p>按两个工作树当前文件与共同基线的净差异统计。包含已复制的改动，未跟踪文件只列路径。相同行数不代表内容相同。</p>
    <table>
      <thead><tr><th>文件</th><th>原方案</th><th>分叉方案</th></tr></thead>
      <tbody>
        {data.files.filter(row => !commonOnly || (row.left && row.right)).map(row => <tr key={row.path}>
          <th scope="row">{row.path}</th><td><Numbers delta={row.left} /></td><td><Numbers delta={row.right} /></td>
        </tr>)}
      </tbody>
    </table>
    {data.total > data.files.length && <p>仅列出前 {data.files.length} 项，双方都改过的路径排在前面。</p>}
  </>;
}

function WorktreeReport({ sessionId }: { sessionId: string }) {
  const { data, loading, error, refetch } = useHostRpcQuery<Comparison>("worktreeCompare.get", { sessionId });
  return <>
    <button disabled={loading} onClick={() => void refetch()}>{loading ? "读取中…" : "刷新对比"}</button>
    {error ? <p role="alert">{error}</p> : data && <Stats data={data} />}
  </>;
}

export function apply(ctx: Context) {
  ctx.slots.register("hub.pages", {
    id: "worktree-compare:page", key: name, meta: { label: "方案对比", icon: <GitBranch size={15} /> },
    component: ({ sessionFile, onClose }) => <section className="wc-page" aria-label="方案对比">
      <main>
        <header><h2>方案对比</h2><button aria-label="返回会话" onClick={onClose}><X size={16} /></button></header>
        <p>从回复分叉到新工作树后，在分叉会话中打开此页。只读取两边的 Git 统计和会话记录，不改文件或合并分支。</p>
        {sessionFile?.startsWith("harness:") && <WorktreeReport key={sessionFile} sessionId={sessionFile.slice(8)} />}
      </main>
    </section>,
  });
  ctx.composerService.registerSlashInterceptor({
    id: "worktree-compare:open", order: 16,
    onSlashCommand(command, args) {
      return command.toLowerCase() === "compare-fork" && !args.trim() && openPluginPage(name);
    },
  });
}
export default { name, inject, apply };
