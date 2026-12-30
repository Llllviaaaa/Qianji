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
    group, items: entries.map(({ id, label, sourceLabel, icon, contributedBy }) => ({
      id, name: sourceLabel ? label + " · " + sourceLabel : label, icon,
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
          <h2>{group}</h2>
          <div>
            {items.map(({ id, name, icon, disabled }) => (
              <button type="button" key={id} onClick={() => requestOpenSettings(id)}>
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
