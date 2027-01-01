import { ChevronRight, List, SlidersHorizontal } from "lucide-react";
import type { PluginInfo } from "@qianji/protocol";
import { pluginSettings, groupSettings, searchSettings, type SettingsNavEntry } from "../../builtin-plugins/core-settings/settingsEntries";
import { forBotOnly } from "../../builtin-plugins/core-settings/featureCatalog";
import { iconAccentTone } from "./pluginHelpers";
import type { PluginCardProps } from "./PluginCard";
import { usePluginSwitch } from "./PluginSwitch";
import { requestOpenSettings } from "../../lib/shellBridge";

export function settingsDirectory(plugins: readonly PluginInfo[], pages: readonly SettingsNavEntry[], search: string) {
  const available = plugins.filter(plugin => plugin.status !== "untrusted");
  const owners = new Map(available.map(item => [item.id, item]));
  const contributed = pages.filter(page => page.contributedBy && owners.has(page.contributedBy));
  const all = pluginSettings(available, contributed);
  const matches = search.trim() ? searchSettings(all, search) : all;
  return [...groupSettings(matches)].map(([group, entries]) => ({
    group, items: entries.map(({ id, label, sourceLabel, icon, contributedBy, subtitle }) => ({
      id, subtitle, owner: contributedBy, name: sourceLabel ? label + " · " + sourceLabel : label, icon,
      plugin: contributedBy ? owners.get(contributedBy) : undefined,
    })),
  }));
}

export function PluginSettingsDirectory({ groups, reset }: {
  groups: ReturnType<typeof settingsDirectory>;
  reset: () => void;
}) {
  if (!groups.length) return (
    <div className="plugins-empty" role="status">
      没找到相关设置。试试功能名，或查看全部插件。
      <button type="button" className="secondary-button" onClick={reset}>查看全部插件</button>
    </div>
  );
  return (
    <div className="qj-settings-directory">
      {groups.map(({ group, items }) => (
        <section key={group} aria-label={group}>
          <h2>{group === "常用功能" ? "工具与权限" : group}</h2>
          <div>
            {items.map(({ id, name, icon, plugin }) => (
              <button type="button" key={id} data-plugin-destination={id} onClick={() => requestOpenSettings(id)}>
                {icon}
                <span>{name}</span>
                {plugin?.enabled === false && <small>已停用</small>}
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

const commonIds = ["quick-prompts", "memory", "schedule", "web-preview", "code-review", "smart-rewind", "side-chat"];

type SwitchProps = Pick<PluginCardProps, "busy" | "onNotify" | "onRunTask" | "onSyncAppSetting">;

function CommonSwitch({ label, busy, ...options }: SwitchProps & { label: string; plugin: PluginInfo }) {
  const switching = usePluginSwitch(options);
  const { enabled } = options.plugin;
  return <>
    <button type="button" role="switch" aria-label={label} aria-checked={enabled}
      disabled={busy || switching.pending} className={"settings-switch" + (enabled ? " on" : "")}
      onClick={() => switching.request(!enabled)}><span /></button>
    {switching.dialog}
  </>;
}

export function CommonPlugins({ groups, showAll, switches }: {
  groups: ReturnType<typeof settingsDirectory>;
  showAll: () => void;
  switches?: SwitchProps;
}) {
  const catalog = groups.flatMap(group => group.items);
  const common = commonIds.flatMap(owner => catalog.filter(entry => entry.owner === owner).slice(0, 1));
  if (common.length === 0) return null;
  return (
    <section className="qj-common-plugins" aria-label="常用插件">
      <header><h2>常用插件</h2>
        <button type="button" onClick={showAll}><List size={15} />查看全部</button>
      </header>
      {common.map(({ id, name, subtitle, icon, plugin }) => (
        <div className="qj-common-row" key={id} data-plugin={plugin?.id}>
          <button type="button" data-plugin-destination={id} aria-label={name + "设置"} onClick={() => requestOpenSettings(id)}>
            <span className={"plugin-icon-tile tone-" + iconAccentTone(plugin?.id ?? "")} aria-hidden="true">{icon}</span>
            <span className="qj-common-copy"><strong>{name}</strong><small>{subtitle}</small></span>
            {plugin?.enabled === false && <small>已停用</small>}
            <span className="qj-common-configure"><SlidersHorizontal size={15} />设置</span>
          </button>
          {switches && plugin && plugin.canDisable !== false && !forBotOnly(plugin) &&
            <CommonSwitch {...switches} plugin={plugin} label={name} />}
        </div>
      ))}
    </section>
  );
}
