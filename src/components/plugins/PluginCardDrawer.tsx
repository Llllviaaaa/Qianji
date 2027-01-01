import { useState } from "react";
import { useFrontendService } from "@qianji/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { sanitizePreviewUrl, type PluginInfo, type PluginMutationResult } from "@qianji/protocol";
import { Check, ChevronDown, RotateCcw } from "lucide-react";
import { describeError } from "../../lib/errors";
import { pluginClient } from "../../lib/pluginClient";
import { queryKeys } from "../../lib/queries";
import { SettingsGroups } from "./SettingsGroups";
import { configProblem, hasPrivateConfig, hasRenderableConfigSchema } from "./PluginConfigSchemaForm";
import { pluginOutcome } from "./pluginOutcomes";
import { FeaturePreview } from "./FeaturePreview";
import { promptIssue } from "./quickPromptRows";
import { QuickPromptsEditor } from "./QuickPromptsEditor";

type Config = Record<string, unknown>;

function parseConfig(text: string): Config | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Config : null;
  } catch {
    return null;
  }
}

function stringify(config: Config): string {
  return JSON.stringify(config, null, 2);
}

interface Draft {
  base: string;
  text: string;
  watch: boolean;
}

interface EditorProps {
  plugin: PluginInfo;
  cwd: string;
  busy: boolean;
  advancedOnly?: boolean;
  stale?: boolean;
  saveBotConfig?: (config: Config) => Promise<PluginMutationResult>;
}

export function PluginCardDrawer({ plugin, cwd, busy, advancedOnly, stale, saveBotConfig }: EditorProps) {
  const client = useQueryClient();
  const workspace = useFrontendService("workspaceService");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [resetting, setResetting] = useState(false);
  const schema = plugin.configSchema;
  const graphical = schema && hasRenderableConfigSchema(schema);
  const external = plugin.tier !== "builtin";
  const prompt = plugin.id === "quick-prompts" && !external;
  const persisted = stringify(plugin.config ?? {});
  const base = JSON.stringify([persisted, plugin.watch]);
  const text = draft?.text ?? persisted;
  const watch = draft?.watch ?? plugin.watch;
  const value = parseConfig(text);
  const dirty = text !== persisted || watch !== plugin.watch;
  const conflict = dirty && draft?.base !== base;
  const save = useMutation({
    mutationFn: (config: Config) => saveBotConfig ? saveBotConfig(config) : pluginClient.configure({
      id: plugin.id, config,
      ...(external ? { watch } : {}),
      ...(plugin.tier === "workspace" ? { workspace: plugin.workspace ?? cwd } : {}),
    }),
    onSuccess: result => {
      const updated = result.plugin;
      if (!saveBotConfig && updated && updated.tier === plugin.tier && updated.id === plugin.id) {
        client.setQueryData<PluginInfo[]>(queryKeys.plugins(cwd), list => list?.map(item =>
          item.tier === updated.tier && item.id === updated.id ? updated : item));
      }
      if (!saveBotConfig) void client.invalidateQueries({ queryKey: queryKeys.plugins(cwd) });
      setDraft(null);
      setRevealed(false);
    },
  });
  const locked = busy || save.isPending;
  const edit = (nextText: string, nextWatch = watch) => {
    save.reset();
    setResetting(false);
    setDraft(nextText === persisted && nextWatch === plugin.watch ? null
      : { base: draft?.base ?? base, text: nextText, watch: nextWatch });
  };
  const discard = () => {
    setDraft(null);
    setRevealed(false);
    save.reset();
    setResetting(false);
  };
  const problem = !value ? "格式有误，请填写一个完整的 JSON 对象。"
    : stale && dirty ? "请先重试刷新，再保存更改。"
    : conflict ? "设置已在别处更新。请先复制需要保留的内容，再重新读取。"
    : plugin.id === "web-preview" && !external && typeof value.defaultPreviewUrl === "string"
      && value.defaultPreviewUrl && !sanitizePreviewUrl(value.defaultPreviewUrl)
      ? "请使用可预览的 http:// 或 https:// 地址。"
      : configProblem(schema, value) ?? (prompt && dirty ? promptIssue(value) : undefined);
  const outcome = save.data && pluginOutcome(save.data.plugin, "设置已保存。");
  const error = (dirty && problem) || (save.isError ? describeError(save.error) : outcome?.kind === "error" && outcome.text);
  const sensitive = hasPrivateConfig(schema, value ?? plugin.config ?? {});
  const rawEditor = (
    <div className="qj-config-source">
      {!revealed && sensitive ? <div className="qj-private-config">
        <span>原始配置可能含有密钥，打开后会以明文显示。</span>
        <button type="button" className="secondary-button" onClick={() => setRevealed(true)}>显示原始配置</button>
      </div> : <>
        <label htmlFor={"plugin-config-" + plugin.id}>{graphical ? "编辑 JSON" : "JSON 配置"}</label>
        <textarea id={"plugin-config-" + plugin.id} disabled={locked} spellCheck={false}
          value={text} onChange={event => { setRevealed(true); edit(event.target.value); }} aria-invalid={!value} />
        {sensitive && <button type="button" className="secondary-button" onClick={() => setRevealed(false)}>
          隐藏原始配置
        </button>}
      </>}
      {external && !saveBotConfig && <label className="plugin-watch-toggle">
        <input type="checkbox" checked={watch} disabled={locked}
          onChange={event => edit(text, event.target.checked)} />
        源码修改后自动重新加载
      </label>}
    </div>
  );
  const fields = (
    <div className="qj-config-editor" data-settings-dirty={dirty || undefined}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.key.toLowerCase() !== "s" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        if (dirty && value && !problem && !locked && !resetting) save.mutate(value);
      }}>
      {graphical && schema && <>
        {!external && plugin.id !== "smart-rewind" && <FeaturePreview id={plugin.id} value={value ?? plugin.config ?? {}} schema={schema} />}
        {prompt ? <QuickPromptsEditor schema={schema} disabled={locked || !value} value={value ?? plugin.config ?? {}}
          dirty={dirty} conflict={conflict} stale={stale} error={error || undefined} reload={discard}
          retry={() => void client.invalidateQueries({ queryKey: queryKeys.plugins(cwd) })}
          change={next => edit(stringify(next))} commit={(next, done) => {
            if (!locked && !stale && !conflict && !promptIssue(next) && !configProblem(schema, next)) {
              save.mutate(next, { onSuccess: () => done() });
            }
          }} /> : <SettingsGroups builtin={!external} pluginId={plugin.id} schema={schema} value={value ?? plugin.config ?? {}}
          disabled={locked || !value} showErrors={dirty}
          pickDirectory={workspace ? () => workspace.pickFolder({ select: false }) : undefined}
          onChange={next => edit(stringify(next))} />}
        {!external && plugin.id === "smart-rewind" && <FeaturePreview id={plugin.id} value={value ?? plugin.config ?? {}} schema={schema} />}
      </>}
      {graphical ? (
        <details className="qj-feature-more" onToggle={event => { if (!event.currentTarget.open) setRevealed(false); }}>
          <summary><ChevronDown size={15} />高级设置</summary>
          {rawEditor}
        </details>
      ) : rawEditor}
      {resetting ? <div className="qj-config-actions qj-config-reset" role="group" aria-label="确认恢复默认设置">
        <span>清空自定义选项？保存后会使用插件提供的默认值。</span>
        <button className="secondary-button" type="button" onClick={() => setResetting(false)}>取消</button>
        <button className="secondary-button danger" type="button" onClick={() => edit("{}")}>确认恢复</button>
      </div> : <div className="qj-config-actions">
        <button type="button" className="qj-config-defaults" disabled={locked}
          onClick={() => setResetting(true)}><RotateCcw size={14} />恢复默认</button>
        <div className="qj-config-status" role={error ? "alert" : "status"}>
          {error || (dirty ? "有未保存的更改" : outcome?.text)}
        </div>
        {dirty && <button type="button" className="secondary-button"
          disabled={locked} onClick={discard}>{conflict ? "重新读取" : "取消"}</button>}
        <button type="button" className="primary-button" aria-keyshortcuts="Control+s Meta+s" disabled={locked || !dirty || !!problem}
          onClick={() => { if (value && !problem) save.mutate(value); }}>
          <Check size={14} />{save.isPending ? "正在保存…" : graphical ? "保存更改" : "保存配置"}
        </button>
      </div>}
    </div>
  );
  return advancedOnly ? <details className="qj-feature-more" onToggle={event => { if (!event.currentTarget.open) setRevealed(false); }}>
    <summary><ChevronDown size={15} />高级设置</summary>
    <p>{external ? "请按插件说明填写 JSON 对象。若没有额外要求，保留原值即可。" : "仅用于覆盖插件参数。上方的功能设置会单独保存。"}</p>
    {fields}
  </details> : fields;
}
