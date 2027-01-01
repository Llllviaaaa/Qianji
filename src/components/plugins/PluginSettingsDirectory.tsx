import { ChevronRight } from "lucide-react";
import type { PluginInfo } from "@qianji/protocol";
import { pluginSettings, groupSettings, searchSettings, type SettingsNavEntry } from "../../builtin-plugins/core-settings/settingsEntries";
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
      disabled: contributedBy && owners.get(contributedBy)?.enabled === false,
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
            {items.map(({ id, name, icon, disabled }) => (
              <button type="button" key={id} data-plugin-destination={id} onClick={() => requestOpenSettings(id)}>
                {icon}
                <span>{name}</span>
                {disabled && <small>已停用</small>}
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

export function CommonPlugins({ groups, showAll }: { groups: ReturnType<typeof settingsDirectory>; showAll: () => void }) {
  const catalog = groups.flatMap(group => group.items);
  const common = commonIds.flatMap(owner => catalog.filter(entry => entry.owner === owner).slice(0, 1));
  if (common.length === 0) return null;
  return (
    <section className="qj-common-plugins" aria-label="常用插件">
      <header><h2>常用插件</h2>
        <button type="button" onClick={showAll}>查看全部 <ChevronRight size={14} /></button>
      </header>
      {common.map(item =>
        <button type="button" key={item.id} data-plugin-destination={item.id}
          aria-label={item.name + "设置"} onClick={() => requestOpenSettings(item.id)}>
          {item.icon}
          <span><strong>{item.name}</strong><small>{item.subtitle}</small></span>
          {item.disabled && <small>已停用</small>}
          <span className="qj-common-configure">设置</span>
        </button>)}
    </section>
  );
}
