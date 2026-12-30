import { useState } from "react";
import type { SkillInfo } from "@qianji/protocol";
import { Search, X } from "lucide-react";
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

  const enabled = skills.filter(skill => skill.enabled).length;

  return (
    <div>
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
            placeholder="搜索技能、/skill 命令或插件来源…"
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
        <small>已启用 {enabled} / {skills.length}</small>
      </div>

      <SkillsSettingsSection
        key={cwd}
        cwd={cwd}
        search={search}
        onNotify={onNotify}
        onCloseSettings={onCloseSettings}
      />
    </div>
  );
}
