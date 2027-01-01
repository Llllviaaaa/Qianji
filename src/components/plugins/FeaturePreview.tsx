import { ArrowRight, Code2, FileCode, GitCompare, History, Link2, Quote, Share2, Sparkles, Zap } from "lucide-react";

import { promptIssue } from "./QuickPromptsEditor";

function QuickPromptPreview({ value }: { value: Record<string, unknown> }) {
  const title = typeof value.customLabel === "string" ? value.customLabel.trim() : "";
  const prompt = typeof value.customPrompt === "string" ? value.customPrompt.trim() : "";
  const hint = promptIssue(value);
  const buttons = [
    value.showArchitecture !== false && <span key="architecture"><Code2 />梳理项目架构</span>,
    value.showBugHunt !== false && <span key="bugs"><Sparkles />排查潜在缺陷</span>,
    value.showGitReview !== false && <span key="git"><GitCompare />审查未提交变更</span>,
    title && prompt && <span key="custom" title={prompt}><Zap />{title}</span>,
    ...(Array.isArray(value.extraPrompts) ? value.extraPrompts.map((row, index) =>
      typeof row?.label === "string" && row.label.trim() && typeof row.prompt === "string" && row.prompt.trim()
        ? <span key={index} title={row.prompt}><Zap />{row.label}</span> : null) : []),
  ].filter(Boolean);
  return (
    <section className="qj-feature-preview" aria-label="项目首页预览">
      <header>项目首页预览</header>
      <div>{buttons.length ? buttons : "当前不显示快捷指令"}</div>
      {hint
        ? <small>{hint}，自定义指令就会出现在这里。</small>
        : <small>{value.sendImmediately === true && buttons.length > 0 ? "点击后会直接发送。" : ""}
          {buttons.length ? "快速对话首页只显示自定义指令。" : "首页保留「添加快捷指令」入口。"}</small>}
    </section>
  );
}

function DiagramExample({ value }: { value: Record<string, unknown> }) {
  return (
    <section className="qj-feature-preview qj-diagram-example" aria-label="图表效果示例">
      <header>同一段内容，打开后看图，关闭后看代码</header>
      <div>
        <figure>
          <figcaption>Mermaid</figcaption>
          {value.enableMermaid === false ? <code>graph LR; 开始 --&gt; 完成</code> :
            <div className="qj-flow-example"><span>开始</span><ArrowRight aria-hidden="true" /><span>完成</span></div>}
        </figure>
        <figure>
          <figcaption>PlantUML</figcaption>
          {value.enablePlantUml === false ? <code>用户 -&gt; 服务: 请求</code> :
            <div className="qj-sequence-example"><span>用户</span><b>请求</b><span>服务</span></div>}
        </figure>
      </div>
    </section>
  );
}

function RewindExample({ value }: { value: Record<string, unknown> }) {
  return (
    <section className="qj-feature-preview" aria-label="回退效果示例">
      <header>如果回到上一条消息</header>
      <div>
        <span><History />恢复对话</span>
        <span><FileCode />{value.defaultMode === "conversation" ? "保留当前代码" : "有快照时一并恢复代码"}</span>
      </div>
      <small>{value.protectDraft === false ? "草稿不会自动暂存，覆盖前会请你确认。" : "现在输入框里的草稿会暂存，之后可以恢复。"}</small>
    </section>
  );
}

/** Illustrate the settings with local examples. Never use a real message or bill in the preview. */
export function FeaturePreview({ id, value, schema }: {
  id: string;
  value: Record<string, unknown>;
  schema: Record<string, unknown>;
}) {
  if (id === "diagram-viewer") return <DiagramExample value={value} />;
  if (id === "smart-rewind") return <RewindExample value={value} />;
  if (id === "observability") {
    const properties = schema.properties as Record<string, { default?: unknown }> | undefined;
    const interval = value.autoRefreshMs ?? properties?.autoRefreshMs?.default;
    const lines = value.defaultTailLines ?? properties?.defaultTailLines?.default;
    if (typeof interval !== "number" || interval < 1000 || interval > 30000 ||
      typeof lines !== "number" || lines < 50 || lines > 1000) return null;
    return (
      <section className="qj-feature-preview qj-cost-example" aria-label="诊断刷新示例">
        <header>运行诊断打开时</header>
        <strong>每 {interval / 1000} 秒刷新</strong>
        <small>每次读取最近 {lines} 条日志。{value.showStatusBarPill === false ? "状态栏不显示运行提示。" : ""}</small>
      </section>
    );
  }
  if (id === "quick-prompts") return <QuickPromptPreview value={value} />;
  if (id === "message-actions") {
    const actions = [
      value.enableShare !== false && <span key="share"><Share2 />分享</span>,
      value.enablePermalink !== false && <span key="anchor"><Link2 />定位此消息</span>,
      value.enableQuoteReply !== false && <span key="quote"><Quote />引用追问</span>,
    ].filter(Boolean);
    return (
      <section className="qj-feature-preview" aria-label="消息操作预览">
        <header>回复下方的快捷操作</header>
        <div>{actions.length ? actions : "这三项操作都已隐藏"}</div>
      </section>
    );
  }
  if (id === "session-usage") {
    const properties = schema.properties as Record<string, { default?: unknown }> | undefined;
    const rate = value.usdToCnyRate ?? properties?.usdToCnyRate?.default;
    const amount = value.currency === "USD" ? "$1.00"
      : typeof rate === "number" && Number.isFinite(rate) && rate > 0 ? "约合 " + rate + " 元" : "请填写有效的汇率";
    return (
      <section className="qj-feature-preview qj-cost-example" aria-label="费用换算示例">
        <header>以 1 美元的对话费用为例</header>
        <strong>{amount}</strong>
        <small>{value.showCostInToolbar === false ? "输入框旁不显示金额，可在用量详情中查看。" :
          "有费用时，金额会显示在输入框旁。"}</small>
      </section>
    );
  }
  return null;
}
