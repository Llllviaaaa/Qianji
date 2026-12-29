import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SkillInfo, SkillScope } from "@qianji/protocol";
import { Check, Eye, FileText, FolderOpen, Play, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { builtinCopy, scopeBadgeLabel } from "./skillPresentation";
import { useSkillEditor } from "./useSkillEditor";
import { agent } from "../../lib/agent";
import { describeError } from "../../lib/errors";
import { queryKeys } from "../../lib/queries";
import { insertComposerText } from "../../lib/insertComposerText";
import { skillClient } from "../../lib/skillClient";
import { isTauriDesktop } from "../../lib/tauriRuntime";

type ScopeFilter = "all" | SkillScope;

export interface SkillsSettingsSectionProps {
  cwd: string;
  search: string;
  onNotify: (notice: { kind: "success" | "error"; text: string } | null) => void;
  onCloseSettings?: () => void;
}

const NO_SKILLS: SkillInfo[] = [];

export function SkillsSettingsSection({ cwd, search, onNotify, onCloseSettings }: SkillsSettingsSectionProps) {
  const queryClient = useQueryClient();
  const inTauri = isTauriDesktop();
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [creating, setCreating] = useState(false);
  const [createScope, setCreateScope] = useState<"user" | "project">("user");
  const [createName, setCreateName] = useState("");
  const [createDesc, setCreateDesc] = useState("");
  const editor = useSkillEditor(cwd, onNotify);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  const skillsQuery = useQuery({
    queryKey: queryKeys.skills(cwd),
    queryFn: () => skillClient.list(cwd),
  });

  const skills = skillsQuery.data ?? NO_SKILLS;
  const needle = search.trim().toLowerCase().replace(/^\/skill(?:\s*:\s*|\s+|$)/, "");

  const counts = useMemo(() => {
    const base = { all: skills.length, builtin: 0, user: 0, project: 0 };
    for (const s of skills) {
      base[s.scope] += 1;
    }
    return base;
  }, [skills]);

  const filtered = useMemo(() => {
    return skills.filter((item) => {
      const display = builtinCopy(item);
      if (scopeFilter !== "all" && item.scope !== scopeFilter) return false;
      if (needle === "") return true;
      return `${item.name} ${item.description} ${display?.label ?? ""} ${display?.description ?? ""} ${item.pluginId ?? ""} ${item.path}`.toLowerCase().includes(needle);
    });
  }, [skills, scopeFilter, needle]);

  const refreshSkills = (next?: SkillInfo[]) => {
    if (next !== undefined) {
      queryClient.setQueryData(queryKeys.skills(cwd), next);
    } else {
      void queryClient.invalidateQueries({ queryKey: queryKeys.skills(cwd) });
    }
  };

  const toggleMutation = useMutation({
    mutationFn: (params: { skill: SkillInfo; enabled: boolean }) =>
      skillClient.toggle({ path: params.skill.path, cwd, enabled: params.enabled }),
    onSuccess: (res, vars) => {
      refreshSkills(res.skills);
      onNotify({
        kind: "success",
        text: `${vars.enabled ? "已启用" : "已停用"}技能 "${vars.skill.name}"。`,
      });
    },
    onError: (err) => onNotify({ kind: "error", text: describeError(err) }),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      skillClient.create({
        scope: createScope,
        cwd,
        name: createName.trim(),
        description: createDesc.trim(),
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.skills(cwd) });
      setCreating(false);
      setCreateName("");
      setCreateDesc("");
      onNotify({ kind: "success", text: `已创建技能 "${res.skill.name}"。` });
    },
    onError: (err) => onNotify({ kind: "error", text: describeError(err) }),
  });

  const saveMutation = useMutation({
    mutationFn: (input: NonNullable<ReturnType<typeof editor.saveInput>>) => skillClient.save(input.payload),
    onSuccess: (res, { request, payload }) => {
      queryClient.setQueryData(queryKeys.skills(payload.cwd), res.skills);
      editor.finish(payload.path, request);
      onNotify({ kind: "success", text: "已保存技能文档（SKILL.md）。" });
    },
    onError: (err) => onNotify({ kind: "error", text: describeError(err) }),
  });

  const deleteMutation = useMutation({
    mutationFn: (path: string) => skillClient.delete({ path, cwd }),
    onSuccess: (res, path) => {
      refreshSkills(res.skills);
      setConfirmDeletePath(null);
      editor.finish(path);
      onNotify({ kind: "success", text: "已删除自定义技能。" });
    },
    onError: (err) => onNotify({ kind: "error", text: describeError(err) }),
  });

  const busy =
    toggleMutation.isPending
    || createMutation.isPending
    || saveMutation.isPending
    || deleteMutation.isPending;

  if (skillsQuery.isPending) {
    return <div className="plugins-empty">正在读取技能目录…</div>;
  }

  if (skillsQuery.isError) {
    return (
      <div className="plugin-inline-alert error">
        <span>读取技能列表失败：{describeError(skillsQuery.error)}</span>
        <button type="button" className="plugin-ghost-btn" onClick={() => void skillsQuery.refetch()}>
          重试
        </button>
      </div>
    );
  }

  return (
    <div className="skills-panel"
      data-settings-dirty={editor.dirty || (creating && !!(createName || createDesc)) || undefined}
      onKeyDown={event => {
      if (event.key !== "Escape" || event.nativeEvent.isComposing || editor.dialog) return;
      if (!confirmDeletePath && !editor.path && !creating) return;
      event.preventDefault();
      event.stopPropagation();
      if (busy) return;
      if (confirmDeletePath) setConfirmDeletePath(null);
      else if (editor.path) editor.switchTo(null);
      else if (!createName && !createDesc) setCreating(false);
      else onNotify({ kind: "error", text: "新技能尚未保存，请完成创建或点击取消。" });
    }}>
      {editor.dialog}
      {needle && <div role="status">匹配 {filtered.length} / {skills.length} 个技能</div>}
      <div className="skills-toolbar">
        <div className="skills-filter-pills" role="tablist" aria-label="技能来源筛选">
          {([
            { id: "all", label: "全部", count: counts.all },
            { id: "builtin", label: "内置", count: counts.builtin },
            { id: "user", label: "个人", count: counts.user },
            { id: "project", label: "项目", count: counts.project },
          ] as const).map((pill) => (
            <button
              key={pill.id}
              type="button"
              role="tab"
              aria-selected={scopeFilter === pill.id}
              className={scopeFilter === pill.id ? "active" : ""}
              onClick={() => setScopeFilter(pill.id)}
            >
              {pill.label}
              <span>{pill.count}</span>
            </button>
          ))}
        </div>

        <div className="skills-toolbar-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => void skillsQuery.refetch()}
          >
            <RefreshCw size={13} />
            <span>刷新</span>
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={busy}
            onClick={() => setCreating((v) => !v)}
          >
            <Plus size={13} />
            <span>新建技能</span>
          </button>
        </div>
      </div>

      {creating && (
        <div className="skills-create-card">
          <header>
            <strong>新建技能</strong>
            <button type="button" className="icon-button" aria-label="关闭新建技能" onClick={() => setCreating(false)}>
              <X size={14} />
            </button>
          </header>
          <div className="skills-scope-Segment">
            <button
              type="button"
              className={createScope === "user" ? "active" : ""}
              aria-pressed={createScope === "user"}
              onClick={() => setCreateScope("user")}
            >
              所有项目
            </button>
            <button
              type="button"
              disabled={cwd.trim() === ""}
              className={createScope === "project" ? "active" : ""}
              aria-pressed={createScope === "project"}
              onClick={() => setCreateScope("project")}
            >
              仅当前项目
            </button>
          </div>
          <div className="skills-create-grid">
            <label className="qj-field">
              <span>技能名称</span>
              <input placeholder="例如 repo-audit" value={createName} onChange={event => setCreateName(event.target.value)} />
            </label>
            <label className="qj-field">
              <span>技能用途</span>
              <input placeholder="什么时候用这个技能？" value={createDesc} onChange={event => setCreateDesc(event.target.value)} />
            </label>
          </div>
          <footer>
            <button type="button" className="secondary-button" onClick={() => setCreating(false)}>
              取消
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={busy || createName.trim() === "" || createDesc.trim() === ""}
              onClick={() => createMutation.mutate()}
            >
              <Check size={13} />
              <span>创建</span>
            </button>
          </footer>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="plugins-empty">没有匹配的技能。换个关键词，或切换到「全部」。</div>
      ) : (
        <div className="skills-list">
          {filtered.map((skill) => {
            const display = builtinCopy(skill);
            const isReadOnly = skill.readOnly === true || skill.scope === "builtin";
            const isOpen = editor.path === skill.path;
            return (
              <article
                key={skill.path}
                className={`skill-item-card${skill.enabled ? "" : " is-disabled"}`}
                data-skill-name={skill.name}
                data-skill-scope={skill.scope}
              >
                <div className="skill-item-main">
                  <div className="skill-item-info">
                    <div className="skill-item-title-row">
                      <strong>{display?.label ?? skill.name}</strong>
                      <span className={`skill-scope-badge${skill.scope === "project" ? " project" : ""}`}>
                        {scopeBadgeLabel(skill.scope, skill.readOnly, skill.pluginId)}
                      </span>
                      <span className="skill-slash-tag">/skill:{skill.name}</span>
                      {!skill.enabled && <span className="skill-disabled-badge">已停用</span>}
                    </div>
                    <p className="skill-item-desc">{display?.description ?? skill.description}</p>
                    {isOpen && <span className="skill-item-path">{skill.path}</span>}
                  </div>

                  <div className="skill-item-actions">
                    {skill.enabled && (
                      <button
                        type="button"
                        className="secondary-button"
                        title={`将 /skill:${skill.name} 放到输入框开头，保留已有文字`}
                        disabled={editor.dirty || (creating && !!(createName || createDesc))}
                        onClick={() => {
                          insertComposerText(`/skill:${skill.name} `, "skill");
                          onCloseSettings?.();
                        }}
                      >
                        <Play size={13} />
                        <span>使用</span>
                      </button>
                    )}
                    {inTauri && skill.path.trim() !== "" && (
                      <button
                        type="button"
                        className="plugin-ghost-btn"
                        title="在文件管理器中显示 SKILL.md"
                        onClick={() => void agent.revealPathInFileManager(skill.path).catch((err) => onNotify({ kind: "error", text: describeError(err) }))}
                      >
                        <FolderOpen size={12.5} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="plugin-ghost-btn"
                      disabled={busy}
                      onClick={() => { setConfirmDeletePath(null); editor.switchTo(isOpen ? null : skill.path); }}
                    >
                      {isReadOnly ? <Eye size={12.5} /> : <FileText size={12.5} />}
                      <span>{isOpen ? "收起" : isReadOnly ? "查看" : "编辑"}</span>
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={skill.enabled}
                      aria-label={`${skill.enabled ? "停用" : "启用"}技能 ${skill.name}`}
                      disabled={busy}
                      className={`settings-switch ${skill.enabled ? "on" : ""}`}
                      onClick={() => toggleMutation.mutate({ skill, enabled: !skill.enabled })}
                    >
                      <span />
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="skill-inline-editor">
                    <textarea
                      className="skill-editor-textarea"
                      value={editor.loading ? "正在读取 SKILL.md…" : editor.content}
                      readOnly={isReadOnly || busy || editor.loading}
                      onChange={(event) => editor.update(event.target.value)}
                      spellCheck={false}
                    />
                    <div className="skill-editor-footer">
                      {isReadOnly ? (
                        <small className="skill-item-path">
                          {skill.pluginId
                            ? `由插件 "${skill.pluginId}" 随包提供（只读）；如需覆盖，可在全局或项目目录创建同名技能。`
                            : "内置技能随千机版本自动升级；如需定制，可在全局或项目目录创建同名技能覆盖。"}
                        </small>
                      ) : confirmDeletePath === skill.path ? (
                        <div className="skill-delete-confirm">
                          <span>确认永久删除该技能目录？</span>
                          <button
                            type="button"
                            className="plugin-ghost-btn danger"
                            disabled={busy}
                            onClick={() => deleteMutation.mutate(skill.path)}
                          >
                            确认删除
                          </button>
                          <button
                            type="button"
                            className="plugin-ghost-btn"
                            onClick={() => setConfirmDeletePath(null)}
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="plugin-ghost-btn danger"
                          disabled={busy}
                          onClick={() => setConfirmDeletePath(skill.path)}
                        >
                          <Trash2 size={12.5} />
                          <span>删除</span>
                        </button>
                      )}

                      {!isReadOnly && (
                        <div className="skill-editor-save">
                          <button
                            type="button"
                            className="secondary-button"
                            disabled={busy}
                            onClick={() => editor.switchTo(null)}
                          >
                            关闭
                          </button>
                          <button
                            type="button"
                            className="primary-button"
                            disabled={busy || editor.loading}
                            onClick={() => {
                              const input = editor.saveInput(skill.path);
                              if (input) saveMutation.mutate(input);
                            }}
                          >
                            <Check size={13} />
                            <span>保存 SKILL.md</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
