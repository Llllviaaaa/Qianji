import { Code2, GitCompare, Link2, Quote, Share2, Sparkles, Zap } from "lucide-react";

export function incompletePrompt(value: Record<string, unknown>) {
  const title = typeof value.customLabel === "string" && value.customLabel.trim() !== "";
  const prompt = typeof value.customPrompt === "string" && value.customPrompt.trim() !== "";
  if (title !== prompt) return title ? "请再填入指令内容" : "请再填入按钮名称";
}

function QuickPromptPreview({ value }: { value: Record<string, unknown> }) {
  const title = typeof value.customLabel === "string" ? value.customLabel.trim() : "";
  const prompt = typeof value.customPrompt === "string" ? value.customPrompt.trim() : "";
  const hint = incompletePrompt(value);
  const buttons = [
    value.showArchitecture !== false && <span key="architecture"><Code2 />梳理项目架构</span>,
    value.showBugHunt !== false && <span key="bugs"><Sparkles />排查潜在缺陷</span>,
    value.showGitReview !== false && <span key="git"><GitCompare />审查未提交变更</span>,
    title && prompt && <span key="custom" title={prompt}><Zap />{title}</span>,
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

/** Illustrate the settings with local examples. Never use a real message or bill in the preview. */
export function FeaturePreview({ id, value, schema }: {
  id: string;
  value: Record<string, unknown>;
  schema: Record<string, unknown>;
}) {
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
