import { useState } from "react";
import { ChevronRight, Sparkles, X } from "lucide-react";
import { rankMarketPlugins, type MarketPluginMatch, type MarketSearchReply, type PluginMarketItem } from "@qianji/protocol";
import { useAppStore } from "../../store";
import { refineMarketResults } from "../../lib/pluginMarketModel";
import { requestMarketDetail } from "../../lib/pluginMarketNavigation";

interface SearchProps {
  cwd: string;
  query: string;
  intent: "search" | "recommend";
  items: readonly PluginMarketItem[];
  favorites?: readonly string[] | ReadonlySet<string>;
  onSelect: (item: PluginMarketItem) => void;
  onClose: () => void;
}

const statusText = {
  available: "可安装", installed: "已安装", update: "可更新", blocked: "暂不可用", builtin: "内置",
};

type Card = MarketSearchReply["matches"][number];

function Results({ cards, onSelect }: { cards: Card[]; onSelect: (index: number) => void }) {
  return (
    <div className="market-suggestions">
      {cards.map((card, index) => (
        <button type="button" className="market-suggestion" key={card.id + index} onClick={() => onSelect(index)}
          aria-label={`打开${card.name}的市场详情`}>
          <span>
            <strong>{card.name}</strong>
            <small>{card.sourceName && `${card.sourceName} · `}{statusText[card.status]}</small>
            <span>{card.reason}</span>
          </span>
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

export function PluginSearchReply({ matches }: MarketSearchReply) {
  const [unavailable, setUnavailable] = useState(false);
  return (
    <section className="market-suggestions-panel" aria-label="对话插件推荐">
      <header><Sparkles size={15} aria-hidden="true" /><strong>插件市场</strong><small>本机与已缓存的目录</small></header>
      {matches.length > 0 ? (
        <>
          <Results cards={matches} onSelect={index => setUnavailable(!requestMarketDetail(matches[index]))} />
          <small>点击查看详情，安装需在市场中确认。</small>
        </>
      ) : <small>本地目录没有匹配的插件。试试换个关键词，或到插件市场刷新来源。</small>}
      {unavailable && <small role="alert">暂时无法打开市场，请稍后重试。</small>}
    </section>
  );
}

export function PluginMarketSearch(props: SearchProps) {
  // Drop stale answers (including in-flight requests) when the user changes
  // query, workspace, model, source or installation state.
  const model = useAppStore(s => s.model);
  const key = JSON.stringify([props.cwd, props.query, props.intent, model?.provider, model?.id, [...props.favorites ?? []],
    props.items.map(item => [item.sourceId, item.id, item.version, item.revision, item.status])]);
  return <SearchSession key={key} {...props} model={model} />;
}

function SearchSession({ items, query, intent, favorites, onClose, onSelect, model }: SearchProps & {
  model: { provider: string; id: string } | null;
}) {
  const [pending, setPending] = useState(false);
  const [answer, setAnswer] = useState<MarketPluginMatch[] | "failed" | null>(null);
  const recommend = intent === "recommend";
  const local = rankMarketPlugins(items, query, { favorites: [...favorites ?? []], recommend, limit: 28 });
  const refined = Array.isArray(answer);
  const visible = refined ? answer : local.slice(0, 4);
  const needInput = !recommend && !query.trim();
  const enhance = async () => {
    setPending(true);
    try {
      setAnswer(await refineMarketResults(items, local, query, intent, model));
    } catch {
      setAnswer("failed");
    } finally {
      setPending(false);
    }
  };
  return (
    <section className="market-suggestions-panel" aria-label={recommend ? "为我推荐" : "AI 找插件"}>
      <header>
        <Sparkles size={15} aria-hidden="true" />
        <strong>{recommend ? "为我推荐" : "AI 找插件"}</strong>
        <small aria-live="polite">{refined ? "模型精选" : recommend ? "参考收藏、已安装和下载量" : "本地匹配"}</small>
        <button type="button" aria-label="关闭插件推荐" onClick={onClose}><X size={15} /></button>
      </header>
      {visible.length ? (
        <Results cards={visible.map(({ item, reason }) => ({ ...item, reason }))} onSelect={index => onSelect(visible[index].item)} />
      ) : (
        <small>{needInput ? "在上方输入需求，例如「帮我把重复的行删掉」。" : "没有匹配的插件，试试更换关键词或来源。"}</small>
      )}
      {!needInput && !refined && items.some(item => item.status !== "blocked") && (
        <footer>
          <button type="button" onClick={() => void enhance()} disabled={pending}>
            {pending ? "模型筛选中…" : "用模型增强"}
          </button>
          <small>点击后将{recommend ? "" : "需求和"}候选插件摘要发送给{model?.id || "默认模型"}，不发送工作区文件。</small>
        </footer>
      )}
      {answer === "failed" && !pending && <small role="alert">模型暂不可用或未给出有效匹配，已保留本地结果。</small>}
    </section>
  );
}
