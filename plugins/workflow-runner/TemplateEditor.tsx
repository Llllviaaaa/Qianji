import { useState } from "react";
import { ArrowLeft, Check, Copy, FileCheck2, RefreshCw, Save, Trash2 } from "lucide-react";
import { callHostRpc, useHostRpcQuery } from "@qianji/client";
import { errorMessage } from "@qianji/protocol";
import {
  flowPath, focusHint, MAX_ATTEMPTS, MAX_FOCUS, MAX_NAME, MAX_TEMPLATES, MAX_TURNS, pathLabels, paths, stages,
  type Flow, type LaunchPreview, type Recipe, type SavedTemplate, type WorkflowPath,
} from "./shared.ts";

interface Draft extends Omit<Recipe, "budget"> {
  title: string;
  budget: string;
  source?: SavedTemplate;
}

function asDraft(flow?: Flow, source?: SavedTemplate): Draft {
  const recipe = source?.recipe ?? flow;
  return {
    title: source?.title ?? "", goal: recipe?.goal ?? "", criteria: recipe?.criteria ?? "",
    focus: recipe?.focus ?? {}, budget: String(recipe?.budget ?? ""),
    path: source?.recipe.path ?? (flow ? flowPath(flow) : "review"), source,
  };
}

function draftRecipe(draft: Draft): Recipe {
  const focus: Recipe["focus"] = {};
  for (const stage of paths[draft.path]) {
    const text = draft.focus[stage]?.trim();
    if (text) focus[stage] = text;
  }
  return {
    goal: draft.goal.trim(), criteria: draft.criteria.trim(), path: draft.path, focus,
    budget: draft.budget ? Number(draft.budget) : null,
  };
}

function templateRef(item?: SavedTemplate) {
  return item && { id: item.id, revision: item.revision };
}

function PlanReview({ plan, busy, invalid, back, start }: {
  plan: LaunchPreview; busy: boolean; invalid: boolean; back: () => void; start: () => void;
}) {
  const { recipe, project, model, sourceName } = plan;
  return <section aria-label="工作流预览" className="flow-check">
    <header><FileCheck2 size={18} /><h3>确认工作流</h3><span>尚未启动</span></header>
    <dl>
      <dt>项目</dt><dd>{project}</dd>
      <dt>模型</dt><dd>{model}</dd>
      {sourceName && <><dt>基于模板</dt><dd>{sourceName}</dd></>}
      <dt>目标</dt><dd>{recipe.goal}</dd>
      <dt>验收标准</dt><dd>{recipe.criteria}</dd>
      <dt>估算预算</dt><dd>{recipe.budget === null ? "未设置金额上限" : "$" + recipe.budget}</dd>
    </dl>
    <ol className="flow-steps">
      {paths[recipe.path].map((stage, index) => <li key={stage}>
        <strong>{index + 1} · {stages[stage]}</strong>
        <span>{stage === "change" ? "需另行确认，允许编辑和写入工作区文件" : "只读检查"}</span>
        {recipe.focus[stage] && <p>{recipe.focus[stage]}</p>}
      </li>)}
    </ol>
    <p>只启动第一步，不运行命令。后续步骤需逐步确认。每步最多 {MAX_TURNS} 轮，整个流程含重试最多 {MAX_ATTEMPTS} 次尝试。</p>
    {recipe.budget !== null && <p>按模型用量估算，达到预算后停止后续轮次。单次请求仍可能超额，服务端重试费用未计入。</p>}
    {plan.revision && <p role="alert">开始新流程后，此处将显示新记录，之前的流程无法从这里继续。</p>}
    <footer>
      <button disabled={busy} onClick={back}><ArrowLeft size={14} />返回编辑</button>
      <button className="flow-primary" disabled={busy || invalid} onClick={start}>
        <Check size={14} />确认并开始{stages[paths[recipe.path][0]]}
      </button>
    </footer>
  </section>;
}

interface EditorProps {
  sessionId: string;
  flow?: Flow;
  reuse: boolean;
  unavailable: boolean;
  onClose: () => void;
  onStarted: () => Promise<void>;
}

export function TemplateEditor({ sessionId, flow, reuse, unavailable, onClose, onStarted }: EditorProps) {
  const library = useHostRpcQuery<SavedTemplate[]>("workflow.templates", { sessionId });
  const [draft, setDraft] = useState(() => asDraft(reuse ? flow : undefined));
  const [plan, setPlan] = useState<LaunchPreview>();
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<{ action: "replace" | "delete"; item: SavedTemplate }>();
  const { source } = draft;
  const recipe = draftRecipe(draft);
  const valid = !!recipe.goal && !!recipe.criteria &&
    (recipe.budget === null || (Number.isFinite(recipe.budget) && recipe.budget > 0));
  const revision = flow?.revision ?? null;
  const stale = !!plan && revision !== plan.revision;
  const changed = JSON.stringify(asDraft(undefined, source)) !== JSON.stringify(draft);
  const rows = library.data ?? [];
  const canSave = valid && !!draft.title.trim() && !library.loading && !library.error;
  const patch = (part: Partial<Draft>) => {
    setDraft({ ...draft, ...part });
    setNotice("");
    setConfirmation(undefined);
    setProblem("");
  };
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setConfirmation(undefined);
    setNotice("");
    setProblem("");
    try {
      await action();
    } catch (err) {
      setProblem(errorMessage(err));
      setPlan(undefined);
    } finally {
      setBusy(false);
    }
  };
  const save = (update: boolean) => perform(async () => {
    const saved = await callHostRpc<SavedTemplate>("workflow.saveTemplate", {
      sessionId, title: draft.title, recipe, source: update ? templateRef(source) : undefined,
    });
    setDraft(asDraft(undefined, saved));
    setNotice(`已${update ? "更新" : "保存"}「${saved.title}」，同一项目的其他会话也能使用。`);
    await library.refetch();
  });
  const choose = (item: SavedTemplate) => {
    setDraft(asDraft(undefined, item));
    setConfirmation(undefined);
    setNotice("已载入「" + item.title + "」，可针对本次任务调整。");
    setProblem("");
  };
  const remove = (item: SavedTemplate) => perform(async () => {
    await callHostRpc("workflow.deleteTemplate", { sessionId, source: templateRef(item) });
    if (source?.id === item.id) setDraft({ ...draft, source: undefined, title: "" });
    setNotice("已删除「" + item.title + "」，不会影响当前草稿和已启动的流程。");
    await library.refetch();
  });
  const preview = () => perform(async () => {
    setPlan(await callHostRpc<LaunchPreview>("workflow.preview", {
      sessionId, revision, template: recipe, source: templateRef(source),
    }));
  });
  const start = () => perform(async () => {
    if (!plan || stale) return;
    await callHostRpc("workflow.run", {
      sessionId, revision: plan.revision, previewKey: plan.key, confirmed: true, stage: paths[plan.recipe.path][0],
    });
    await onStarted();
  });

  if (plan) return <>
    <PlanReview plan={plan} busy={busy} invalid={stale || unavailable} back={() => setPlan(undefined)} start={() => void start()} />
    {stale && <p role="alert">会话里的工作流已改变，请返回编辑后重新预览。</p>}
  </>;

  return <>
    <section aria-label="项目模板" className="flow-library">
      <header>
        <h3>项目模板 <small>{rows.length} / {MAX_TEMPLATES}</small></h3>
        <button title="刷新项目模板" aria-label="刷新项目模板" disabled={busy || library.loading}
          onClick={() => { setConfirmation(undefined); void library.refetch(); }}><RefreshCw size={14} /></button>
      </header>
      {library.error ? <p role="alert">{library.error}</p> : library.loading ? <p>正在读取模板…</p>
        : !rows.length ? <p>填写下方内容后可保存模板。模板只保存在本机，按项目目录区分。</p>
          : <ul>{rows.map(item => <li key={item.id}>
            <div><strong>{item.title}</strong><small>{pathLabels[item.recipe.path]}</small></div>
            <button disabled={busy} aria-label={"使用模板 " + item.title}
              onClick={() => changed ? setConfirmation({ action: "replace", item }) : choose(item)}>使用模板</button>
            <button disabled={busy} aria-label={"删除模板 " + item.title}
              onClick={() => setConfirmation({ action: "delete", item })}><Trash2 size={14} /></button>
          </li>)}</ul>}
      {confirmation && <div className="flow-decision">
        <p>{confirmation.action === "delete" ? "删除模板「" + confirmation.item.title + "」？已运行的流程不受影响。"
          : "载入「" + confirmation.item.title + "」将替换当前草稿。尚未保存的修改会丢失。"}</p>
        <button onClick={() => setConfirmation(undefined)}>取消</button>
        <button onClick={() => confirmation.action === "delete" ? void remove(confirmation.item) : choose(confirmation.item)}>
          {confirmation.action === "delete" ? "确认删除" : "替换草稿"}
        </button>
      </div>}
      {notice && <p role="status">{notice}</p>}
    </section>
    <fieldset className="flow-fields" disabled={busy}>
      <label>步骤组合
        <select value={draft.path} onChange={e => patch({ path: e.target.value as WorkflowPath })}>
          {Object.entries(pathLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <label>任务目标<textarea value={draft.goal} rows={2} maxLength={3000} placeholder="例如，检查导出功能的中文文件名处理"
        onChange={e => patch({ goal: e.target.value })} /></label>
      <label>验收标准<textarea value={draft.criteria} rows={2} maxLength={3000} placeholder="写下可从文件中核对的条件和需要的证据"
        onChange={e => patch({ criteria: e.target.value })} /></label>
      <details className="flow-focus">
        <summary>各步关注点（可选）</summary>
        {paths[draft.path].map(stage => <label key={stage}>{stages[stage]}关注点
          <textarea value={draft.focus[stage] ?? ""} rows={2} maxLength={MAX_FOCUS} placeholder={focusHint[stage]}
            onChange={e => patch({ focus: { ...draft.focus, [stage]: e.target.value } })} />
        </label>)}
      </details>
      <label>估算预算（美元，可选）<input type="number" min="0" step="any" placeholder="不设置金额上限"
        value={draft.budget} onChange={e => patch({ budget: e.target.value })} /></label>
      {draft.budget && <p>有预算时，缺少模型价格会暂停执行。预算按模型用量估算，单次请求可能超额。</p>}
      <div className="flow-save">
        <label>模板名称<input maxLength={MAX_NAME} value={draft.title} placeholder="仅保存时需要"
          onChange={e => patch({ title: e.target.value })} /></label>
        {source && <button disabled={!canSave || !changed} onClick={() => void save(true)}><Save size={14} />更新模板</button>}
        <button disabled={!canSave || (!!source && draft.title.trim() === source.title)} onClick={() => void save(false)}>
          {source ? <><Copy size={14} />另存为新模板</> : <><Save size={14} />保存为模板</>}
        </button>
      </div>
      <p>保存不调用模型。请勿把密钥写入模板。{source && "改名后可另存副本，未保存的修改仅用于本次运行。"}</p>
      {source && (library.error || (library.data && !rows.some(row => row.revision === source.revision && row.id === source.id))) &&
        <div className="flow-decision"><p>原模板已变化或无法读取。可以保留输入，改为单独使用。</p>
          <button onClick={() => patch({ source: undefined, title: "" })}>保留为独立草稿</button>
        </div>}
    </fieldset>
    {problem && <p role="alert">{problem}</p>}
    <footer>
      <button className="flow-primary" disabled={busy || !valid || unavailable} onClick={() => void preview()}>预览工作流</button>
      {flow && <button disabled={busy} onClick={onClose}>返回记录</button>}
    </footer>
  </>;
}
