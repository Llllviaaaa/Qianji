import type { PluginMarketManifestSummary, PluginMarketUpdatePreview } from "@qianji/protocol";
import "./marketUpdateComparison.css";

const kinds = { dependencies: "直接依赖", optionalDependencies: "可选依赖", peerDependencies: "对等依赖" };

type Value = string | null | undefined;
function ComparisonRow({ label, from, to }: { label: string; from: Value; to: Value }) {
  const status = from === undefined || to === undefined ? "待核对"
    : from === to ? "" : from === null ? "新增" : to === null ? "移除" : "变更";
  const display = (value: Value) => value === undefined ? "清单未指定" : value === null ? "无" : value;
  return <tr>
    <th scope="row">{label}{status && <span>{status}</span>}</th>
    <td>{display(from)}</td><td>{display(to)}</td>
  </tr>;
}

function modeLabel(pkg: PluginMarketManifestSummary) {
  return pkg.targets?.map(mode => mode === "agent" ? "Agent" : "Bot").join("、");
}

export function MarketUpdateComparison({ preview }: { preview: PluginMarketUpdatePreview }) {
  const { current, next } = preview;
  const entries = (pkg: PluginMarketManifestSummary) => new Map(pkg.dependencies.map(dep => [
    kinds[dep.kind] + " · " + dep.name, dep.range,
  ]));
  const installed = entries(current);
  const proposed = entries(next);
  const dependencies = [...new Set([...installed.keys(), ...proposed.keys()])].sort();
  return (
    <section className="market-update-comparison" aria-label="更新差异">
      <table>
        <caption>更新前核对</caption>
        <thead><tr><th scope="col">项目</th><th scope="col">本机已安装</th><th scope="col">待更新版本</th></tr></thead>
        <tbody>
          <ComparisonRow label="版本" from={current.version} to={next.version} />
          <ComparisonRow label="来源" from={current.source} to={next.source} />
          <ComparisonRow label="Host 入口" from={current.host} to={next.host} />
          <ComparisonRow label="Client 入口" from={current.client} to={next.client} />
          <ComparisonRow label="运行模式" from={modeLabel(current)} to={modeLabel(next)} />
          <ComparisonRow label="所需服务" from={current.inject.join("、") || null} to={next.inject.join("、") || null} />
          {dependencies.length === 0 && <ComparisonRow label="包依赖" from={null} to={null} />}
          {dependencies.map(name => (
            <ComparisonRow key={name} label={name} from={installed.get(name) ?? null} to={proposed.get(name) ?? null} />
          ))}
        </tbody>
      </table>
      {preview.notes.map(note => <p key={note}>{note}</p>)}
      <p>本机入口按已安装文件解析，新版入口按清单和安装规则展示。仅核对声明的运行依赖，不含间接依赖或源码差异。</p>
      <p>更新保留现有启用设置。新增运行模式可能使插件在更多场景运行，清单不会限制代码的实际访问范围。</p>
    </section>
  );
}
