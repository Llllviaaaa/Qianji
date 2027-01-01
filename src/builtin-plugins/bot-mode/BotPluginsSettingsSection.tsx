import { useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { ArrowRight } from "lucide-react";
import { useBotPluginList } from "./useBotPluginList";
import type { SettingsSectionSlotProps, SlotComponentProps } from "@qianji/client-slots";
import { Button } from "@qianji/client-primitives";
import type { PluginInfo } from "@qianji/protocol";
import { openBotSettings } from "./botStore";
import { BotPluginConfigModal } from "./BotPluginsSettingsPane";

/** A link on the shared plugin catalog and a separate editor for dual-host user plugins. */
export function BotPluginsSettingsSection({
  page, ctx,
}: SlotComponentProps<SettingsSectionSlotProps, "root">): ReactElement | null {
  const prefix = "plugin:feature:user:";
  if (page.startsWith(prefix)) {
    const id = page.slice(prefix.length);
    return <BotPluginPreferences key={id} id={id} ctx={ctx} />;
  }
  if (page !== "plugins") return null;
  return (
    <section className="qj-settings-shortcut" data-testid="bot-plugins-settings-section">
      <div>
        <strong>在分身中使用</strong>
        <p>选择分身能使用哪些插件，管理连接和权限。</p>
      </div>
      <Button type="button" variant="secondary" onClick={() => openBotSettings("plugins")}>
        管理分身插件 <ArrowRight size={14} />
      </Button>
    </section>
  );
}

function BotPluginPreferences({ id, ctx }: { id: string; ctx?: Context }) {
  const { plugins, load } = useBotPluginList(ctx);
  const plugin = plugins?.find(item => item.id === id && item.tier === "user" &&
    item.status !== "untrusted" && item.targets?.includes("agent") && item.targets.includes("bot"));
  const [editing, setEditing] = useState<PluginInfo>();
  if (!plugin && !editing) return null;
  return (
    <section className="qj-settings-shortcut">
      <div>
        <strong>分身中的设置</strong>
        <p>上面的选项只用于普通对话。分身有自己的设置，修改一边不会影响另一边。</p>
      </div>
      <Button type="button" variant="secondary" disabled={!plugin} onClick={() => setEditing(plugin)}>
        编辑分身设置 <ArrowRight size={14} />
      </Button>
      {editing && <BotPluginConfigModal pluginId={editing.id} pluginName={editing.name}
        configSchema={editing.configSchema} initialConfig={editing.config} ctx={ctx}
        onSaved={load} onClose={() => setEditing(undefined)} />}
    </section>
  );
}
