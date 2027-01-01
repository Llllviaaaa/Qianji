import { ShieldAlert, ShieldCheck } from "lucide-react";
import type { usePluginsPanelState } from "./usePluginsPanelState";

export function WorkspaceTrustBanner({ state }: { state: ReturnType<typeof usePluginsPanelState> }) {
  const currentTrust = state.trustQuery.data?.current;
  const busy = state.actionMutation.isPending || state.trustMutation.isPending;
  if (!currentTrust) return null;
  return (
    <div className={`plugins-trust-banner${currentTrust.trusted ? " trusted" : ""}`}>
      <div className="plugins-trust-body">
        <strong>
          {currentTrust.trusted ? "工作区已信任" : "工作区尚未信任"}
        </strong>
        <p>
          <code>{currentTrust.workspace}</code>
          {currentTrust.pluginIds.length > 0 && ` · 项目插件 ${currentTrust.pluginIds.join("、")}`}
        </p>
        <p>信任后允许加载项目记忆、配置和插件。插件可以执行代码，请先核实项目来源。</p>
      </div>
      <div>
        {currentTrust.trusted ? (
          <button type="button" className="secondary-button" disabled={busy} onClick={() => state.trustMutation.mutate(false)}>
            <ShieldAlert size={13} />
            <span>撤销信任</span>
          </button>
        ) : (
          <button type="button" className="primary-button" disabled={busy} onClick={() => state.trustMutation.mutate(true)}>
            <ShieldCheck size={13} />
            <span>信任并启用项目插件</span>
          </button>
        )}
      </div>
    </div>
  );
}
