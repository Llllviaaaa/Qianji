import type { Context } from "@deepseek-ai/cordis";
import { errorMessage } from "@qianji/protocol";
import { useState } from "react";
import { CheckCircle2, Clock, RefreshCw, X } from "lucide-react";
import { callHostRpc, openPluginPage, showToast, useFrontendService, useHostRpcQuery } from "@qianji/client";
import type { RecoveryItem } from "./shared.ts";
import "./style.css";

export const name = "task-recovery";
export const inject = ["slots", "sessionService", "navigationService", "composerService"];
const LABELS = { interrupted: "意外中断", error: "执行失败", "max-turns": "达到轮次上限" };
const RESULT = { ok: "已返回", failed: "失败", unknown: "结果未知" };
interface Listing { items: RecoveryItem[]; invalid: number; automatic: boolean; storageProblem: boolean }

function RecoveryRow({ item, refresh }: {
  item: RecoveryItem; refresh: () => Promise<void>;
}) {
  const sessions = useFrontendService("sessionService");
  const navigation = useFrontendService("navigationService");
  const [busy, setBusy] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const attention = !!item.unknown || item.writesPossible;
  const act = async (action: "open" | "dismiss" | "resume") => {
    if (busy) return;
    setBusy(true);
    try {
      if (action !== "dismiss" && (!sessions || !navigation)) throw new Error("会话服务尚未连接");
      if (action !== "open") {
        await callHostRpc(`taskRecovery.${action}`, {
          sessionId: item.sessionId, runId: item.runId, version: item.version, reviewed,
        });
      }
      if (action === "dismiss") {
        showToast("已从恢复列表移除，原会话仍保留。", "info");
        await refresh();
      } else {
        const file = `harness:${item.sessionId}`;
        await sessions?.switchSession(item.cwd, file);
        navigation?.navigate({ kind: "session", cwd: item.cwd, file }, { syncStore: false });
      }
    } catch (err) {
      showToast(errorMessage(err), "error");
      await refresh();
    } finally { setBusy(false); }
  };
  return (
    <article className="recovery-row">
      <div className="recovery-line">
        <span className="recovery-reason">{LABELS[item.outcome]}</span>
        <time>{new Date(item.started).toLocaleString()}</time>
      </div>
      <h3>{item.title}</h3>
      <p className="recovery-path">{item.cwd}</p>
      {item.objective && item.objective !== item.title && <p>{item.objective}</p>}
      {item.steps.length > 0 && (
        <details>
          <summary>工具记录 · 已返回 {item.completed} · 失败 {item.failed} · 结果未知 {item.unknown}</summary>
          <ol aria-label="最近 20 次工具调用">
            {item.steps.map((step) => (
              <li key={step.seq}><code>#{step.seq} {step.name}</code><span>{RESULT[step.status]}</span></li>
            ))}
          </ol>
        </details>
      )}
      {item.blocked ? <p role="alert">{item.blocked}</p> : attention && (
        <label className="recovery-check">
          <input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />
          我已查看原会话，核对了可能已执行的操作。只读接续不会重放写入。
        </label>
      )}
      <div className="recovery-actions">
        <button disabled={busy} onClick={() => void act("open")}>查看原会话</button>
        <button className="recovery-go" disabled={busy || !!item.blocked || (attention && !reviewed)}
          onClick={() => void act("resume")}>只读接续</button>
        <button className="recovery-dismiss" title="只移出列表，保留原会话" disabled={busy}
          onClick={() => void act("dismiss")}>移出列表</button>
      </div>
    </article>
  );
}

function RecoveryPage({ onClose }: { onClose?: () => void }) {
  const { data, loading, error, refetch } = useHostRpcQuery<Listing>("taskRecovery.list", {}, { refreshIntervalMs: 15000 });
  return (
    <section className="recovery-page" aria-label="任务恢复">
      <main>
        <header>
          <h2>任务恢复</h2>
          <button title="刷新" aria-label="刷新" disabled={loading} onClick={() => void refetch()}><RefreshCw size={16} /></button>
          <button title="返回会话" aria-label="返回会话" onClick={onClose}><X size={17} /></button>
        </header>
        <p className="recovery-caption">接续会调用会话模型，仅允许本地文件读取和搜索工具。确认修改前请先核对上次结果。</p>
        {data?.automatic && <p>已开启重启后自动接续只读任务。</p>}
        {error && <p role="alert">{error}</p>}
        {data?.storageProblem && <p role="alert">部分记录未能保存或恢复，请查看原会话。</p>}
        {!!data?.invalid && <p role="alert">{data.invalid} 条记录无法读取。</p>}
        {loading && !data && <p>正在检查最近的任务…</p>}
        {!error && data?.items.length === 0 && (
          <div className="recovery-empty"><CheckCircle2 size={26} /><h3>没有待恢复的任务</h3>
            <p>意外中断、执行失败或达到轮次上限的任务会出现在这里。</p></div>
        )}
        {data?.items.map((item) => (
          <RecoveryRow key={item.runId + "-" + item.version} item={item} refresh={refetch} />
        ))}
      </main>
    </section>
  );
}

export function apply(ctx: Context) {
  ctx.slots.register("hub.pages", {
    id: "task-recovery:page", key: name, meta: { label: "任务恢复", icon: <Clock size={16} /> },
    component: ({ onClose }) => <RecoveryPage onClose={onClose} />,
  });
  ctx.composerService.registerSlashInterceptor({
    id: "task-recovery:open", order: 15,
    onSlashCommand(command, args) {
      if (command.toLowerCase() !== "recover" || args.trim()) return false;
      return openPluginPage(name);
    },
  });
}
export default { name, inject, apply };
