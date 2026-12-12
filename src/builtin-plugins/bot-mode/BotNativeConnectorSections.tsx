import type { Context } from "@deepseek-ai/cordis";
import { SlotHost } from "@qianji/client-slots";
import { BOT_CONNECTOR_PLUGIN_IDS, type BotConnectorPluginKey } from "@qianji/protocol";
import { availableConnectors, connectorKeys, connectorRoute } from "./botConnectorPlugins";
import { adapterConfigured } from "./botDirectConnectors";
import { botDataStore, useBotSnapshot, useBotUiState } from "./botUiAtoms";
import { closeBotConnectorDrilldown } from "./botUiActions";
import { FeishuChannel, ImapChannel, ProcessSensor, TelegramChannel } from "./BotChannelSections";
import { BotLocalCalendar } from "./BotLocalCalendar";
import { DirectConnectorForm } from "./DirectConnectorForm";
import { installAccountSections } from "./BotAccountSections";

const slot = "bot.connector.sections";

function LocalCalendar({ ctx }: { readonly ctx?: Context }) {
  const { connectorOriginTab } = useBotUiState();
  return <BotLocalCalendar ctx={ctx} onBack={() => closeBotConnectorDrilldown(connectorOriginTab)} />;
}

const sections = {
  processes: ProcessSensor, email: ImapChannel, telegram: TelegramChannel, feishu: FeishuChannel,
  calendar: LocalCalendar, meeting_notes: DirectConnectorForm, notion: DirectConnectorForm,
  slack: DirectConnectorForm, custom_webhook: DirectConnectorForm,
};

/** Unmount the owner, including all secret inputs and unsaved form state, when the Bot Host withdraws it. */
export function installNativeConnectorSections(ctx: Context) {
  installAccountSections(ctx);
  const active = new Map<BotConnectorPluginKey, () => void>();
  const sync = () => {
    const flags = availableConnectors(botDataStore.get());
    for (const key of connectorKeys) {
      if (flags[key] === active.has(key)) continue;
      if (!flags[key]) {
        active.get(key)?.();
        active.delete(key);
        continue;
      }
      const pluginId = BOT_CONNECTOR_PLUGIN_IDS[key];
      const id = pluginId + ":settings";
      const Component = sections[key];
      ctx.slots.registry.abdication.clearSlotCrash(slot, id, pluginId);
      active.set(key, ctx.slots.register(slot, {
        id, pluginId, tier: "builtin", key: connectorRoute(key),
        component: props => <Component ctx={props.ctx} adapter={key} />,
      }));
    }
  };
  ctx.effect(() => botDataStore.subscribe(sync));
  sync();
}

export function NativeConnectorSection({ adapter, ctx }: {
  readonly adapter: BotConnectorPluginKey; readonly ctx?: Context;
}) {
  const snapshot = useBotSnapshot();
  if (!availableConnectors(snapshot)[adapter]) return null;
  const connectorId = connectorRoute(adapter);
  return <SlotHost key={connectorId} slotKey={slot} kind="keyed" mode="all" scope="root" routeKey={connectorId}
    registry={ctx?.slots.registry} rootCtx={ctx}
    props={{ connectorId, pluginId: BOT_CONNECTOR_PLUGIN_IDS[adapter],
      connected: adapterConfigured(snapshot, adapter) }}
    fallback={<div role="status">连接器暂不可用，请在分身插件中检查运行状态。</div>} />;
}
