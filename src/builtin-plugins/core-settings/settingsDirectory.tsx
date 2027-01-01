import { createContext, useContext, type ReactElement } from "react";
import { Bot, ChevronRight, Clock3, MessagesSquare, ShieldCheck } from "lucide-react";
import { groupSettings, type SettingsNavEntry } from "./settingsEntries";

type Entry = SettingsNavEntry;
type Group = { name: string; entries: Entry[] };

export function buildSettingsGroups(items: readonly Entry[]) {
  const find = (id: string) => items.find(item => item.id === id);
  const owned = (id: string) => items.find(item => item.contributedBy === id);
  const link = (item: Entry | undefined, label: string, Icon: typeof Bot) => item && ({
    ...item, label, heading: label, icon: <Icon size={16} strokeWidth={1.8} />,
  });
  const group = (name: string, ...entries: (Entry | undefined)[]): Group => ({
    name, entries: entries.filter((entry): entry is Entry => Boolean(entry)),
  });
  const groups = [
    group("偏好设置", find("general"), find("appearance"), find("shortcuts"), find("notifications")),
    group("智能体", find("providers"), link(owned("permission"), "权限", ShieldCheck), owned("memory"),
      find("skills") ?? owned("prompt-context"), find("mcp") ?? owned("mcp")),
    group("连接与自动化", link(find("bot:channels"), "消息渠道", MessagesSquare),
      link(find("bot:general"), "分身", Bot), link(owned("schedule"), "自动化", Clock3)),
    group("扩展", find("plugins"), find("advanced")),
  ].filter(section => section.entries.length);
  const top = groups.flatMap(g => g.entries);
  const extra = items.filter(item => !top.some(other => item.id === other.id));
  const bots = extra.filter(item => item.id.startsWith("bot:"));
  const tools = extra.filter(item => !bots.includes(item));
  const selected = new Set<string>();
  const pick = (name: string, ...ids: string[]) => {
    const entries = ids.map(id => tools.find(item => item.contributedBy === id || item.id === id))
      .filter((entry): entry is Entry => Boolean(entry));
    entries.forEach(item => selected.add(item.id));
    return { name, entries };
  };
  const advanced = [
    pick("工作环境", "computer", "browser", "hooks"),
    pick("恢复与诊断", "smart-rewind", "checkpoints", "observability"),
    pick("执行与恢复策略", "sandbox", "task-recovery", "slots"),
    ...Array.from(groupSettings(tools.filter(item => !selected.has(item.id))), ([name, entries]) => ({ name, entries })),
  ].filter(section => section.entries.length);
  return { groups, top, bots, advanced };
}

interface DirectoryContextValue {
  /** Host pages can project their own controls into the shared header. */
  readonly toolbar?: HTMLDivElement | null;
  readonly sections: readonly Group[];
  readonly open: (id: string) => void;
}

export const SettingsDirectoryContext = createContext<DirectoryContextValue | null>(null);

export function SettingsLinks({ sections, open }: DirectoryContextValue): ReactElement {
  return <div className="qj-settings-links">
    {sections.map(section => <section className="settings-layered-section" key={section.name} data-settings-category={section.name}>
      <h2>{section.name}</h2>
      {section.entries.map(item => (
        <button key={item.id} type="button" data-settings-destination={item.id} onClick={() => open(item.id)}>
          {item.icon}
          <span><strong>{item.label}</strong>
            {item.subtitle && <small>{item.subtitle}</small>}
          </span>
          <ChevronRight size={16} aria-hidden />
        </button>
      ))}
    </section>)}
  </div>;
}

export function AdvancedSettingsPage(): ReactElement | null {
  const directory = useContext(SettingsDirectoryContext);
  return directory ? <SettingsLinks {...directory} /> : null;
}
