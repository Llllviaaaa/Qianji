import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useBotRpcService } from "@qianji/client";
import { Switch } from "@qianji/client-primitives";
import { Blocks, CalendarCheck, CircleAlert, Puzzle, Mail, MessagesSquare, Monitor, RefreshCw,
  Search, Sparkles, Sun, UserRound, type LucideIcon } from "lucide-react";
import {
  centerGroups, requestedChanges, shownGroups, type CenterFilter, type CenterGroup, type CenterItem, type CenterTarget,
} from "./botFeatureCenterModel";
import { BotFeatureCenterSession, planCanApply, type FeatureReview, type FeatureSessionState } from "./botFeatureCenterSession";
import { patchBotUi, useBotSnapshot, useBotUiState } from "./botUiAtoms";
import { openBotConnector, openBotModal, openBotScheduledModal, openBotSettings, showBotStage } from "./botUiModals";

const icons: Record<string, LucideIcon> = {
  daily: Sun, tasks: CalendarCheck, personal: UserRound, computer: Monitor, mail: Mail,
  channels: MessagesSquare, tools: Blocks, extensions: Puzzle,
};

function openTarget(target: CenterTarget) {
  if ("connector" in target) openBotConnector(target.connector, "features");
  if ("tab" in target) openBotSettings(target.tab);
  if ("view" in target) showBotStage();
  if ("view" in target) patchBotUi({
    modal: null, returnModal: null, activeView: target.view, splitChatOpen: false,
    ...(target.view === "library" ? { libSection: "docs" } : {}),
  });
  if ("modal" in target) {
    if (target.modal === "scheduled") openBotScheduledModal(null, { returnToCurrent: true });
    else openBotModal(target.modal, undefined, { returnToCurrent: true });
  }
}

function Advanced() {
  return <button type="button" className="qj-bset-text-link" onClick={() => openTarget({ label: "", tab: "plugins" })}>
    高级分身插件
  </button>;
}

function ChangeReview({ review, applying, session }: {
  review: FeatureReview; applying: boolean; session: BotFeatureCenterSession;
}) {
  const header = useRef<HTMLHeadingElement>(null);
  useEffect(() => { header.current?.focus(); }, []);
  const { plan } = review;
  const external = plan.steps.some(item => item.enabled && item.tier !== "builtin");
  return <div className="qj-feature-review" data-testid="bot-feature-review">
    <h3 tabIndex={-1} ref={header}>{review.title}</h3>
    <p>本次只更改分身设置。切换功能不会自动授权外部账号。</p>
    {plan.steps.length > 0 ? <ul aria-label="将要变更的功能">
      {plan.steps.map(step => <li key={step.id}>
        <strong>{step.enabled ? "启用" : "停用"} {step.name}</strong>
        {step.automatic && <span className="qj-feature-auto">按依赖调整</span>}
        {step.tier !== "builtin" && <span> · {step.tier === "workspace" ? "工作区" : "用户插件"} {step.id} {step.version}</span>}
        {step.reason && <p>{step.reason}</p>}
      </li>)}
    </ul> : !plan.blockers.length && <p>当前设置已经符合要求，无需更改。</p>}
    {external && <p className="qj-feature-warning">外部插件会以当前用户权限运行。请核对来源，只启用你信任的插件。</p>}
    {plan.impacts.length > 0 && <>
      <h4>同时受影响</h4>
      <ul>{plan.impacts.map((item, i) => <li key={item.id + i}><strong>{item.name}</strong> {item.reason}</li>)}</ul>
    </>}
    {plan.warnings.map((note, i) => <p className="qj-feature-warning" key={i}>{note}</p>)}
    {!!plan.blockers.length && <div role="alert" className="qj-feature-warning">
      <strong>暂时无法更改</strong>
      {plan.blockers.map((note, i) => <p key={i}>{note}</p>)}
    </div>}
    <div className="qj-feature-actions">
      <button type="button" className="qj-bset-btn soft sm" onClick={session.cancel} disabled={applying}>取消</button>
      <button type="button" className="qj-bset-btn primary sm" disabled={applying || !planCanApply(plan)}
        onClick={() => void session.confirm()}>{applying ? "正在应用…" : "确认更改"}</button>
    </div>
  </div>;
}

function FeatureRow({ item, session, busy }: {
  item: CenterItem; session: BotFeatureCenterSession; busy: boolean;
}) {
  const hint = item.plugin?.dependencies?.filter(d => d.required && d.id === "bot-patrol").map(d => d.reason);
  return <li className="qj-feature-row" data-bot-function={item.id} data-state={item.status.tone}>
    <div className="qj-feature-copy">
      <div className="qj-feature-name">
        <strong>{item.name}</strong>
        <span className="qj-feature-status">{item.status.label}</span>
      </div>
      <p>{item.description}</p>
      {hint?.length && item.status.tone === "action" ? <p>{hint.join("，")}</p> : null}
      {item.plugin?.overridesBuiltin && <p>当前由外部插件提供</p>}
    </div>
    <div className="qj-feature-links">
      {item.restoreDependencies && <button type="button" className="qj-bset-text-link" disabled={busy}
        onClick={() => void session.preview("恢复" + item.name, [{ id: item.id, enabled: true }])}>恢复依赖</button>}
      {item.actions.map(action => <button key={action.label} type="button" className="qj-bset-text-link"
        onClick={() => openTarget(action)} disabled={busy}>{action.label}</button>)}
    </div>
    {item.canChange && <Switch aria-label={item.name} checked={item.enabled} disabled={busy}
      onCheckedChange={enabled => void session.preview((enabled ? "启用" : "停用") + item.name, requestedChanges([item], enabled))} />}
  </li>;
}

function Group({ group, busy, batch, session }: {
  group: CenterGroup; busy: boolean; batch: boolean; session: BotFeatureCenterSession;
}) {
  const Icon = icons[group.id] ?? Sparkles;
  const enabled = group.items.filter(item => item.enabled).length;
  return <section className="qj-feature-group" aria-label={group.title}>
    <div className="qj-feature-group-head">
      <h3><Icon size={16} aria-hidden="true" />{group.title}</h3>
      <span>{enabled}/{group.items.length} 已启用</span>
      {batch && group.items.length > 1 && <div className="qj-feature-actions">
        {[true, false].map(next => {
          const changes = requestedChanges(group.items, next);
          const label = next ? "整组启用" : "整组停用";
          return changes.length > 0 && <button key={label} type="button" className="qj-bset-btn soft xs" disabled={busy}
            onClick={() => void session.preview(label + " · " + group.title, changes)}>{label}</button>;
        })}
      </div>}
    </div>
    <ul>{group.items.map(item => <FeatureRow key={item.id} item={item} session={session} busy={busy} />)}</ul>
  </section>;
}

export function FeatureCenterView({ state, groups, session }: {
  state: FeatureSessionState; groups: CenterGroup[]; session: BotFeatureCenterSession;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<CenterFilter>("all");
  const busy = state.phase !== "ready";
  const visible = shownGroups(groups, search, filter);
  const showBatches = filter === "all" && !search.trim();
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => { if (state.notice) notice.current?.scrollIntoView?.({ block: "nearest" }); }, [state.notice]);
  return <div data-testid="bot-feature-center" className="qj-feature-center">
    {state.review ? <ChangeReview review={state.review} session={session} applying={state.phase === "applying"} /> : <>
      <div className="qj-feature-toolbar">
        <label className="qj-feature-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" placeholder="搜索功能或应用" aria-label="搜索功能或应用"
            value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        <select className="qj-bset-select compact" aria-label="按状态筛选" value={filter}
          onChange={event => setFilter(event.target.value as CenterFilter)}>
          <option value="all">全部状态</option><option value="on">已启用</option>
          <option value="off">已停用</option><option value="attention">需处理</option>
        </select>
        <button type="button" className="qj-bset-btn soft sm" disabled={busy && state.phase !== "offline"}
          aria-label="刷新功能状态" title="刷新功能状态" onClick={() => void session.refresh()}>
          <RefreshCw size={14} aria-hidden="true" />
        </button>
        <Advanced />
      </div>
      {state.notice && <div ref={notice} className="qj-feature-notice" role={state.notice.error ? "alert" : "status"}>
        {state.notice.error && <CircleAlert size={16} aria-hidden="true" />}{state.notice.text}
      </div>}
      {state.phase === "loading" && <p role="status">正在读取分身状态…</p>}
      {state.phase === "planning" && <p role="status">正在检查依赖与影响…</p>}
      {state.phase !== "offline" && (state.phase !== "loading" || state.plugins.length > 0) &&
        (visible.length > 0
          ? visible.map(group => <Group group={group} key={group.id} batch={showBatches} busy={busy} session={session} />)
          : <div className="qj-feature-empty">没有匹配的功能
            <button type="button" className="qj-bset-text-link" onClick={() => { setFilter("all"); setSearch(""); }}>清除筛选</button>
          </div>)}
    </>}
  </div>;
}

export function BotFeatureCenter({ ctx }: { readonly ctx?: Context }) {
  const rpc = useBotRpcService(ctx);
  const snapshot = useBotSnapshot();
  const { pluginConnectors, mcpStatus } = useBotUiState();
  const session = useMemo(() => new BotFeatureCenterSession(rpc), [rpc]);
  const state = useSyncExternalStore(session.subscribe, session.get, session.get);
  useEffect(() => session.start(), [session]);
  const groups = centerGroups(state.plugins, snapshot, pluginConnectors, mcpStatus);
  return <FeatureCenterView state={state} groups={groups} session={session} />;
}
