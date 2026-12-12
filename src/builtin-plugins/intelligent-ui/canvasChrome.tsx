import type { ReactElement } from "react";
import { Layers, Sparkles } from "lucide-react";

const CANVAS_STARTERS = [
  {
    title: "复利与定投收益模拟器",
    desc: "滑块调节本金、年化与年限，实时计算收益曲线",
    prompt:
      "/ui 做一个复利与月定投收益模拟器，支持滑块调节初始本金、每月定投额、预期年化收益率与投资年限，展示关键指标卡片与增长趋势图，并支持一键把当前配置回传对话。",
  },
  {
    title: "服务架构延迟与成本看板",
    desc: "多指标对比柱状图、可排序表格与流量估算",
    prompt:
      "/ui 做一个 API 架构方案对比看板（单体 / 微服务 / Serverless），支持拖动日均请求量滑块实时重算月度成本、P99 延迟对比图与可筛选对比表。",
  },
  {
    title: "阻尼弹簧振子物理沙箱",
    desc: "独立 HTML Canvas 实时动画与参数控制",
    prompt:
      "/ui 使用 html 引擎做一个交互式阻尼简谐振动物理演示，包含 Canvas 实时动画与刚度系数、阻尼比滑块控制。",
  },
] as const;

/** What the canvas shows before the conversation has any widget: starter prompts to fill in. */
export function CanvasEmptyState({
  onUseStarter,
  onUndo,
  featurePane,
}: {
  readonly onUndo?: () => void;
  readonly onUseStarter: (prompt: string) => void;
  readonly featurePane?: string;
}): ReactElement {
  return (
    <div className="pi-iui-canvas-empty" data-feature-pane={featurePane}>
      <div className="pi-iui-canvas-empty-hero">
        <span className="pi-iui-canvas-empty-icon" aria-hidden="true">
          <Layers size={18} strokeWidth={1.7} />
        </span>
        <h3>交互画布</h3>
        <p>
          对话中由 <code>render_ui</code> 生成的交互式计算器、可视化图表与 HTML 沙箱会在此集中固定展示，支持版本回溯与源码导出。
        </p>
      </div>

      <div className="pi-iui-canvas-starters">
        <span className="pi-iui-canvas-starters-heading">快速填入示例指令</span>
        {onUndo && <button type="button" className="pi-iui-starter-card" onClick={onUndo}>
          撤销填入，恢复原稿
        </button>}
        {CANVAS_STARTERS.map((starter) => (
          <button
            key={starter.title}
            type="button"
            className="pi-iui-starter-card"
            onClick={() => onUseStarter(starter.prompt)}
          >
            <div className="pi-iui-starter-title-row">
              <Sparkles size={13} strokeWidth={1.8} />
              <strong>{starter.title}</strong>
            </div>
            <span>{starter.desc}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** One tab per widget in the conversation. */
export function CanvasWidgetSwitcher({
  groups,
  activeId,
  onSelect,
}: {
  readonly groups: readonly { readonly id: string; readonly latest: { readonly title: string; readonly version: number } }[];
  readonly activeId: string;
  readonly onSelect: (id: string) => void;
}): ReactElement {
  return (
    <div className="pi-iui-canvas-switcher" role="tablist" aria-label="会话组件列表">
      {groups.map((grp) => {
        const isSelected = grp.id === activeId;
        return (
          <button
            key={grp.id}
            type="button"
            role="tab"
            aria-selected={isSelected}
            className={`pi-iui-canvas-pill${isSelected ? " is-active" : ""}`}
            onClick={() => onSelect(grp.id)}
          >
            <span className="pi-iui-canvas-pill-title">{grp.latest.title}</span>
            <small>v{grp.latest.version}</small>
          </button>
        );
      })}
    </div>
  );
}
