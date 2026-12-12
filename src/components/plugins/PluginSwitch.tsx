import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { PluginInfo, PluginSwitchParams, PluginSwitchPlan } from "@qianji/protocol";
import { describeError } from "../../lib/errors";
import { pluginClient } from "../../lib/pluginClient";
import type { AppSettings } from "../../types";
import type { PluginCardProps } from "./PluginCard";
import { cleanDisplayName, PLUGIN_TO_APP_SETTING } from "./pluginHelpers";
import { useMarketDialog } from "./useMarketDialog";

export function switchParams(id: string, enabled: boolean, plugin?: PluginInfo): PluginSwitchParams {
  return { mode: "agent", changes: [{ id, enabled }], workspace: plugin?.workspace };
}

export async function applySwitchPlan(
  params: PluginSwitchParams, plan: PluginSwitchPlan, sync?: PluginCardProps["onSyncAppSetting"],
) {
  if (plan.blockers.length) throw new Error(plan.blockers.join("。"));
  const result = await pluginClient.applySwitch({ ...params, key: plan.key });
  for (const step of plan.steps) {
    const key = PLUGIN_TO_APP_SETTING[step.id];
    if (key && step.tier !== "workspace") sync?.(key, step.enabled as AppSettings[typeof key]);
  }
  return result;
}

export function SwitchPreview({ plan }: { plan: PluginSwitchPlan }) {
  return <>
    {plan.blockers.map(text => <p key={text} role="alert">{text}</p>)}
    {plan.steps.length > 0 && <section aria-label="开关变更">
      <strong>本次变更</strong>
      <ul>{plan.steps.map(step => <li key={step.id}>
        {step.enabled ? "启用" : "停用"} {step.name}
        {step.automatic && <> · 同时变更，{step.reason}</>}
      </li>)}</ul>
    </section>}
    {plan.impacts.length > 0 && <section aria-label="影响范围">
      <strong>同时影响</strong>
      <ul>{plan.impacts.map(item => <li key={item.id + item.reason}>
        {item.name} · {item.reason}
      </li>)}</ul>
    </section>}
    {plan.warnings.map(text => <p key={text}>{text}</p>)}
    {!plan.blockers.length && !plan.steps.length && <p>开关已是目标状态，无需更改。</p>}
  </>;
}

function SwitchDialog({ plan, close, confirm }: { plan: PluginSwitchPlan; close: () => void; confirm: () => void }) {
  const dialog = useMarketDialog();
  const title = useId();
  return <dialog ref={dialog} className="plugin-market-detail" aria-labelledby={title} data-escape-layer=""
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="plugin-market-sheet">
      <header><h2 id={title}>{plan.blockers.length ? "无法切换插件" : "确认插件变更"}</h2></header>
      <div className="plugin-market-body"><SwitchPreview plan={plan} /></div>
      <footer>
        <button type="button" className="secondary-button" onClick={close}>
          {plan.blockers.length || !plan.steps.length ? "关闭" : "取消"}
        </button>
        {!plan.blockers.length && plan.steps.length > 0 &&
          <button type="button" className="primary-button" onClick={confirm}>确认变更</button>}
      </footer>
    </div>
  </dialog>;
}

interface Selection { plan: PluginSwitchPlan; params: PluginSwitchParams }

export function usePluginSwitch({
  plugin, onNotify, onRunTask, onSyncAppSetting,
}: Pick<PluginCardProps, "plugin" | "onNotify" | "onRunTask" | "onSyncAppSetting">) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const apply = ({ params, plan }: Selection) => {
    setSelection(null);
    onRunTask({
      run: () => applySwitchPlan(params, plan, onSyncAppSetting),
      label: (params.changes[0]?.enabled ? "已启用" : "已停用") + "「" + cleanDisplayName(plugin) + "」。",
    });
  };
  const preview = useMutation({
    mutationFn: (params: PluginSwitchParams) => pluginClient.planSwitch(params),
    onSuccess: (plan, params) => {
      // The switch click confirms just this one change. Never infer consent to
      // start external code or to affect another plugin from a simple click.
      if (!plan.blockers.length && !plan.warnings.length && !plan.impacts.length &&
        plan.steps.length === 1 && !plan.steps[0]?.automatic) apply({ params, plan });
      else setSelection({ params, plan });
    },
    onError: error => onNotify({ kind: "error", text: "无法检查插件依赖。" + describeError(error) }),
  });
  return {
    pending: preview.isPending,
    request: (enabled: boolean) => preview.mutate(switchParams(plugin.id, enabled, plugin)),
    dialog: selection && <SwitchDialog plan={selection.plan} close={() => setSelection(null)} confirm={() => apply(selection)} />,
  };
}
