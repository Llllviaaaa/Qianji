import type { Context } from "@deepseek-ai/cordis";
import { useFrontendService, useHostRpcQuery, useNavigationState, useRpcState, useSessionState } from "@qianji/client";
import { Plug } from "lucide-react";

interface Providers {
  providers: readonly unknown[];
}

function SetupAction({ onOpen }: { onOpen: () => void }) {
  // An active provider may be keyless or have failed to list its models.
  // A saved provider can also be waiting for its protocol plugin to load.
  const active = useHostRpcQuery<Providers>("provider.list", {});
  const noActive = !active.loading && active.error === null
    && Array.isArray(active.data?.providers) && active.data.providers.length === 0;
  const saved = useHostRpcQuery<Providers>("provider.configs", {}, { enabled: noActive });
  if (!noActive || saved.loading || saved.error !== null
    || !Array.isArray(saved.data?.providers) || saved.data.providers.length !== 0) return null;

  return (
    <div className="dsh-home-starters">
      <button type="button" className="dsh-home-starter-pill" onClick={onOpen}>
        <Plug size={15} aria-hidden="true" />
        连接模型，开始对话
      </button>
    </div>
  );
}

export function HomeModelSetup({ ctx }: { ctx?: Context }) {
  const navigation = useFrontendService("navigationService", ctx);
  const route = useNavigationState(ctx);
  const session = useSessionState(ctx);
  const rpc = useRpcState(ctx);
  if (!navigation || !rpc?.connected || route?.shellMode !== "agent" || route.settingsOpen
    || session?.connection !== "running" || session.isSwitchingModel || session.model !== null
    || session.availableModels.length > 0) return null;

  // Unmount while settings are open so closing them rechecks both registries.
  return <SetupAction key={rpc.reconnectCount} onOpen={() => navigation.openSettings("providers")} />;
}
