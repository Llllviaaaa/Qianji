import { useContext, useState, useSyncExternalStore } from "react";
import type { PluginInfo } from "@qianji/protocol";
import { slotActivity, type SlotActivityRow } from "../../kernel/slots/activity";
import { SlotKernelContext, useResolvedScopeTarget } from "../../kernel/slots/boundaries";
import "./pluginSlotDetails.css";

const statuses = {
  mounted: "当前命中", hidden: "已挂载，被覆盖", recent: "最近命中，已离开",
  waiting: "已注册，当前未命中", failed: "渲染失败", abdicated: "已让出槽位",
};

const kinds = {
  single: "单选", keyed: "按键匹配", list: "列表", chain: "条件链", wrapper: "装饰器", factory: "组件工厂",
};

function SlotRow({ row, activeSession }: { row: SlotActivityRow; activeSession: boolean }) {
  const scope = row.scope === "root" ? "全局" : activeSession ? "当前会话" : "无活动会话";
  const status = statuses[row.status];
  return <li data-slot-status={row.status}>
    <div>
      <strong>{row.slotKey}</strong>
      {row.routeKey && <code>{row.routeKey}</code>}
      <span>{status}{row.count > 1 ? " × " + row.count : ""}</span>
    </div>
    <small>{scope} · {kinds[row.kind]} · {row.tier} · {row.entryId}</small>
    {row.override && <div>指定优先项 {row.override}</div>}
    {row.reason && <div className="qj-slot-failure">失败原因 · {row.reason}</div>}
    {row.providerIds.length > 0 && <div>
      {row.status === "abdicated" ? "实际接管" : "当前提供方"} · {row.providerIds.join("、")}
    </div>}
    {row.status === "abdicated" && !row.providerIds.length && <div>
      {row.kind === "wrapper" ? "已跳过该装饰器" : row.recentProviderId
        ? "最近接管 · " + row.recentProviderId + "（已离开该页）" : "当前未观察到接管插件"}
    </div>}
    {row.status === "failed" && <div>当前没有可用的回退项</div>}
  </li>;
}

/** Subscribe only while expanded. A plugin detail view never reruns matchKey, select or render. */
export function SlotReport({ plugin }: { plugin: PluginInfo }) {
  const { registry } = useContext(SlotKernelContext);
  const tracker = slotActivity(registry);
  useSyncExternalStore(registry.subscribe, registry.getVersion, registry.getVersion);
  useSyncExternalStore(tracker.subscribe, tracker.getVersion, tracker.getVersion);
  const scope = useResolvedScopeTarget(registry, "session-maybe", undefined);
  const sessionId = scope && scope.scope !== "root" ? scope.sessionId : null;
  const [filter, setFilter] = useState("");
  const { rows, dependencies } = tracker.inspect(registry, plugin.id, sessionId);
  const query = filter.trim().toLowerCase();
  const filtered = rows.filter(row =>
    [row.slotKey, row.entryId, row.routeKey, ...row.providerIds].some(key => key?.toLowerCase().includes(query)));
  const counts = {
    mounted: rows.filter(row => row.status === "mounted").length,
    failures: rows.filter(row => row.status === "abdicated" || row.status === "failed").length,
  };
  return <div>
    {plugin.inject?.length ? <p>后台依赖 · {plugin.inject.join("、")}</p> : null}
    {plugin.missingInject?.length ? <p className="qj-slot-failure">缺少服务 · {plugin.missingInject.join("、")}</p> : null}
    {plugin.provides?.length ? <p>提供服务 · {plugin.provides.join("、")}</p> : null}
    {dependencies.length > 0 && <p>前端依赖 · {dependencies.join("、")}</p>}
    {rows.length === 0 ? <p>当前没有注册的界面槽位。</p> : <>
      <p>全局及当前会话 · 命中 {counts.mounted} 项，异常 {counts.failures} 项</p>
      {(rows.length > 3 || filter) && <input
        type="search" aria-label="筛选槽位" placeholder="按槽位、键或提供方筛选"
        value={filter} onChange={event => setFilter(event.target.value)}
      />}
      {filtered.length ? <ul>{filtered.map((row, i) =>
        <SlotRow key={row.entryId + i} row={row} activeSession={Boolean(sessionId)} />)}</ul>
        : <p>没有匹配的槽位。</p>}
    </>}
  </div>;
}

export function PluginSlotDetails({ plugin }: { plugin: PluginInfo }) {
  const [open, setOpen] = useState(false);
  return <details className="qj-plugin-slots" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>运行详情与槽位</summary>
    {open && <SlotReport plugin={plugin} />}
  </details>;
}
