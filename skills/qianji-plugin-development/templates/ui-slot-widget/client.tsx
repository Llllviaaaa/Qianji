import type { Context } from "@deepseek-ai/cordis";
import { Sparkles } from "lucide-react";
import { showToast, useActiveSession, usePluginConfig } from "@qianji/client";
import type { SlotComponentProps, SlotPropsOf } from "@qianji/client-slots";

interface DemoWidgetConfig {
  label: string;
}

const WIDGET_CSS = `
.widget-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--qj-radius-md);
  border: 1px solid var(--qj-border-default);
  background: var(--qj-bg-surface);
  color: var(--qj-text-primary);
}
.widget-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
}
.widget-meta {
  font-size: 11.5px;
  color: var(--qj-text-secondary);
  word-break: break-all;
}
.widget-btn {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border-radius: var(--qj-radius-sm);
  border: 1px solid var(--qj-border-default);
  background: var(--qj-bg-elevated);
  color: var(--qj-text-primary);
  font-size: 11.5px;
  cursor: pointer;
}
.widget-btn:hover {
  background: var(--qj-bg-hover);
}
`;

type InspectorWidgetProps = SlotComponentProps<
  SlotPropsOf<"workbench.inspector.sections">,
  "session-maybe"
>;

function InspectorWidgetSection({ cwd }: InspectorWidgetProps) {
  const session = useActiveSession();
  const config = usePluginConfig<DemoWidgetConfig>("demo-widget", { label: "Ready" });
  const activeCwd = cwd || session.cwd || "New Chat";
  return (
    <section className="widget-section">
      <div className="widget-head">
        <span>{config.label}</span>
        <Sparkles size={12} />
      </div>
      <span className="widget-meta">{activeCwd}</span>
      <button
        type="button"
        className="widget-btn"
        onClick={() => showToast(`Active workspace: ${activeCwd}`, "info")}
      >
        <span>Inspect</span>
      </button>
    </section>
  );
}

export const name = "demo-widget-client";
export const inject = ["slots", "styles"];

export function apply(ctx: Context): void {
  ctx.styles.inject(WIDGET_CSS, "widget");
  // Mount quietly inside the Right Workbench Inspector (zero global chrome clutter).
  ctx.slots.register("workbench.inspector.sections", {
    id: "demo-widget-inspector",
    order: 60,
    component: InspectorWidgetSection,
  });
}
