import type { Context } from "@deepseek-ai/cordis";
import { SlotHost } from "@qianji/client-slots";
import { accountKeys, accountProviders, isAccountCard, type AccountProvider } from "./botAccountConnectors";
import { accountDirectory } from "./botAccountDirectory";
import { BotConnectorDetailView } from "./BotConnectorDetailView";
import { BotGitHubOAuthConfigCard } from "./BotGitHubOAuthConfigCard";
import { botDataStore, botUiStore, useBotSnapshot, useBotUiState } from "./botUiAtoms";
import { closeBotConnectorDrilldown } from "./botUiActions";

const slot = "bot.connector.sections";
const route = (id: string) => "builtin:account:" + id;

function AccountSettings({ ctx, connectorId, provider }: {
  ctx?: Context; connectorId: string; provider: AccountProvider;
}) {
  const snapshot = useBotSnapshot();
  const ui = useBotUiState();
  const row = accountDirectory(snapshot, ui.pluginConnectors, ui.mcpStatus)
    .find(item => item.key === provider && item.entry.id === connectorId);
  if (!row) return null;
  if (ui.settingsTab === "vault" && provider === "github") return <BotGitHubOAuthConfigCard ctx={ctx} />;
  return <BotConnectorDetailView key={connectorId} ctx={ctx} connectorId={connectorId} pluginEntry={row.entry}
    mcpStatus={ui.mcpStatus} onBack={() => closeBotConnectorDrilldown(ui.connectorOriginTab)} />;
}

/** Use the same keyed slot as the nine direct adapters. Preserve the public connector id for extension sections. */
export function installAccountSections(ctx: Context) {
  const owners = new Map<AccountProvider, () => void>();
  const sync = () => {
    const snapshot = botDataStore.get();
    const catalog = botUiStore.get().pluginConnectors;
    for (const provider of accountKeys) {
      const mounted = catalog.some(item => item.nativeOAuth === provider && isAccountCard(item, snapshot));
      if (mounted === owners.has(provider)) continue;
      if (!mounted) {
        owners.get(provider)?.();
        owners.delete(provider);
        continue;
      }
      const { pluginId, ids } = accountProviders[provider];
      const id = pluginId + ":settings";
      ctx.slots.registry.abdication.clearSlotCrash(slot, id, pluginId);
      owners.set(provider, ctx.slots.register(slot, {
        id, pluginId, tier: "builtin", key: ids.map(route),
        component: props => <AccountSettings ctx={props.ctx} provider={provider} connectorId={props.connectorId} />,
      }));
    }
  };
  ctx.effect(() => botDataStore.subscribe(sync));
  ctx.effect(() => botUiStore.subscribe(sync));
  sync();
}

export function AccountSection({ ctx, provider, connectorId, connected }: {
  ctx?: Context; provider: AccountProvider; connectorId: string; connected: boolean;
}) {
  const pluginId = accountProviders[provider].pluginId;
  return <SlotHost key={connectorId} slotKey={slot} kind="keyed" mode="all" scope="root" routeKey={route(connectorId)}
    registry={ctx?.slots.registry} rootCtx={ctx} props={{ connectorId, pluginId, connected }}
    fallback={<div role="status">账号设置暂不可用，请在分身插件中检查运行状态。</div>} />;
}
