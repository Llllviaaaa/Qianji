import { useState } from "react";
import type { SkillInfo, SkillScope } from "@qianji/protocol";
import { ChevronDown, ListFilter, Search, X } from "lucide-react";
import type { Notice } from "./pluginHelpers";
import { SkillsSettingsSection } from "./SkillsSettingsSection";

export interface SkillsCapabilityDrawerProps {
  cwd: string;
  skills: readonly SkillInfo[];
  onNotify: (notice: Notice) => void;
  onCloseSettings?: () => void;
}

/** Skills search and management share the same workspace and query cache. */
export function SkillsCapabilityDrawer({
  cwd,
  skills,
  onNotify,
  onCloseSettings,
}: SkillsCapabilityDrawerProps) {
  const [search, setSearch] = useState("");

  const [scope, filter] = useState<"all" | SkillScope>("all");
  const scopes = { all: "全部范围", builtin: "内置", user: "个人", project: "当前项目" } as const;

  return (
    <div className="qj-skills-settings">
      <div className="qj-skills-search">
        <label className="plugins-search-box skills-drawer-search">
          <Search size={13.5} aria-hidden="true" />
          <input
            type="search"
            value={search}
            onKeyDown={event => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing || !search) return;
              event.preventDefault();
              event.stopPropagation();
              setSearch("");
            }}
            placeholder="按名称或用途搜索"
            aria-label="搜索 Agent 技能" data-settings-field="skill-search"
            onChange={(event) => setSearch(event.target.value)}
          />
          {search !== "" && (
            <button
              type="button"
              className="plugins-search-clear"
              aria-label="清空技能搜索"
              onClick={() => setSearch("")}
            >
              <X size={12} />
            </button>
          )}
        </label>
        <label className="skills-filter-pills qj-skill-scope">
          <ListFilter size={16} /><span>{scopes[scope]}</span><ChevronDown size={14} />
          <select value={scope} aria-label="技能来源筛选" onChange={event => {
            const choice = event.target.value;
            if (choice === "all" || choice === "builtin" || choice === "project" || choice === "user") filter(choice);
          }}>
            {Object.entries(scopes).map(([value, name]) =>
              <option key={value} value={value}>{name} ({skills.filter(skill => value === "all" || skill.scope === value).length})</option>)}
          </select>
        </label>
      </div>

      <SkillsSettingsSection
        key={cwd}
        cwd={cwd}
        scopeFilter={scope}
        search={search}
        onNotify={onNotify}
        onCloseSettings={onCloseSettings}
      />
    </div>
  );
}
