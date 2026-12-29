import { useMutation } from "@tanstack/react-query";
import { useBotPluginList } from "../../builtin-plugins/bot-mode/useBotPluginList";
import { describeError } from "../../lib/errors";
import { PluginCardDrawer } from "./PluginCardDrawer";
import { hasRenderableConfigSchema } from "./PluginConfigSchemaForm";

/** The Agent can discover an installed Bot extension but cannot manage its state or preferences. */
export function BotExtensionSettings({ id }: { id: string }) {
  const { rpc, plugins, failed, load, accept } = useBotPluginList();
  const plugin = plugins?.find(item => item.id === id && item.tier === "user" &&
    item.status !== "untrusted" && item.targets?.includes("bot"));
  const toggle = useMutation({
    mutationFn: async (enabled: boolean) => {
      if (!rpc) throw new Error("暂时无法连接分身。");
      const result = await rpc.call("plugin.setScope", { id, mode: "bot", enabled });
      accept(result.plugins);
      if (result.plugins.find(p => p.id === id)?.enabled !== enabled) {
        throw new Error("开关尚未生效，请检查分身插件状态。");
      }
    },
  });
  const retry = (
    <div className="plugin-inline-alert error" role="alert">
      暂时无法读取分身设置。请检查连接后重试。
      <button type="button" className="secondary-button" disabled={!rpc} onClick={() => void load()}>重试</button>
    </div>
  );
  if (!rpc || (!plugin && failed)) return retry;
  if (!plugin && !plugins) return <p role="status">正在读取分身设置…</p>;
  if (!plugin) return retry;
  return (
    <article className="qj-feature" data-feature-id={id} aria-label={plugin.name + "分身设置"}>
      {failed && retry}
      <div className="qj-feature-enable">
        <div>
          <strong>在分身启用</strong>
          <small>开关立即生效。下方的选项保存后只用于分身。</small>
        </div>
        <button type="button" role="switch" aria-label={"在分身启用 " + plugin.name}
          aria-checked={plugin.enabled} disabled={failed || toggle.isPending || plugin.canDisable === false}
          className={"settings-switch" + (plugin.enabled ? " on" : "")}
          onClick={() => toggle.mutate(!plugin.enabled)}><span /></button>
      </div>
      {(plugin.error || toggle.isError) && <p role="alert">{plugin.error || describeError(toggle.error)}</p>}
      <PluginCardDrawer plugin={plugin} cwd="" busy={toggle.isPending} stale={failed}
        advancedOnly={!hasRenderableConfigSchema(plugin.configSchema)}
        saveBotConfig={async config => {
          const result = await rpc.call("plugin.configure", { id, config });
          accept(result.plugins);
          return result;
        }} />
    </article>
  );
}
