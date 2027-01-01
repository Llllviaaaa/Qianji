import { useId, useState } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import type { McpServerConfig } from "../../types";
import { usePreferenceSave } from "./FeatureControls";
import { formatShellArgLine, MCP_PRESET_TEMPLATES } from "./pluginHelpers";
import { serverDraft, validateServer, type ServerDraft } from "./mcpServerDraft";

interface EditorProps {
  cwd: string;
  servers: McpServerConfig[];
  pluginEnabled: boolean;
  onSave: (server: McpServerConfig) => void | Promise<boolean>;
  initial?: McpServerConfig;
  onCancel?: () => void;
}

function Credentials({ local, rows, change, error }: {
  local: boolean;
  rows: ServerDraft["credentials"];
  change: (rows: ServerDraft["credentials"]) => void;
  error?: string;
}) {
  const label = local ? "环境变量" : "请求头";
  return (
    <div className="qj-credentials" role="group" aria-label={label}>
      <div className="qj-connection-heading">
        <span>{label} <small>选填</small></span>
        <button type="button" className="secondary-button" onClick={() => change([...rows, { key: "", value: "" }])}>
          <Plus size={14} />添加{label}
        </button>
      </div>
      {rows.map((row, i) => {
        const update = (part: Partial<typeof row>) => change(rows.map((item, index) => index === i ? { ...item, ...part } : item));
        return (
          <div className="qj-credential-row qj-field" key={row.savedKey ?? i}>
            <input aria-label={label + "名称 " + (i + 1)} value={row.key} disabled={!!row.savedKey} spellCheck={false}
              placeholder={local ? "变量名" : "例如 Authorization"} onChange={event => update({ key: event.target.value })} />
            <input type="password" autoComplete="new-password" aria-label={label + "值 " + (i + 1)}
              value={row.value} placeholder={row.savedKey ? "已保存，留空不变" : local ? "值" : "例如 Bearer 加令牌"}
              onChange={event => update({ value: event.target.value })} />
            <button type="button" className="icon-button" aria-label={"移除" + label + " " + (i + 1)}
              onClick={() => change(rows.filter((_, index) => index !== i))}><X size={15} /></button>
          </div>
        );
      })}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

function ConnectionForm({
  cwd, initial, servers, onSave, onCancel, transport, pluginEnabled,
}: EditorProps & { transport: ServerDraft["transport"] }) {
  const [base] = useState(() => serverDraft(transport, cwd, initial));
  const [draft, setDraft] = useState(base);
  const persist = usePreferenceSave();
  const [reuse, setReuse] = useState(false);
  const [replacement, setReplacement] = useState<ServerDraft | null>(null);
  const targetId = useId();
  const local = transport === "stdio";
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  const active = pluginEnabled && (initial?.enabled ?? true);
  const validation = validateServer(draft, servers, initial);
  const targetError = "error" in validation && validation.field === "target" && draft.target ? validation.error : undefined;
  const reuseCheck = draft.credentials.some(row => row.savedKey && !row.value) &&
    (base.target !== draft.target || base.cwd !== draft.cwd);
  const change = (part: Partial<ServerDraft>) => {
    if ("target" in part || "cwd" in part || "credentials" in part) setReuse(false);
    setReplacement(null);
    setDraft({ ...draft, ...part });
  };
  const reset = (next = base) => {
    setReplacement(null);
    persist.clearFailure();
    setDraft(next);
    setReuse(false);
  };
  return (
    <fieldset className="qj-form-body" disabled={persist.saving} data-settings-dirty={dirty || undefined}>
      {local && !initial && (
        <div className="qj-preset-list" role="group" aria-label="用模板填写">
          <small>用模板填写</small>
          {MCP_PRESET_TEMPLATES.map(preset => {
            const exists = servers.some(server => server.id === preset.id);
            const selected = preset.id === draft.presetId;
            return (
              <button key={preset.id} type="button" aria-pressed={selected} disabled={exists}
                title={exists ? "已添加" : preset.name}
                onClick={() => {
                  const next = {
                    ...base, presetId: preset.id, name: preset.name,
                    target: formatShellArgLine([preset.command, ...preset.buildArgs(cwd)]),
                  };
                  if (!dirty) reset(next);
                  else if (JSON.stringify(draft) !== JSON.stringify(next)) setReplacement(next);
                }}>
                {exists ? "✓ " : ""}{preset.badge}
              </button>
            );
          })}
        </div>
      )}
      {replacement && <div className="qj-replace-template" role="group" aria-label="确认替换模板">
        <span>改用「{replacement.name}」？将清空当前命令、环境变量和连接选项。</span>
        <button type="button" className="secondary-button" onClick={() => setReplacement(null)}>保留原内容</button>
        <button type="button" className="secondary-button" onClick={() => reset(replacement)}>替换模板</button>
      </div>}
      <label className="qj-field">
        <span>服务名称 <small>选填</small></span>
        <input value={draft.name} placeholder={local ? "默认使用程序名" : "默认使用网站域名"}
          onChange={event => change({ name: event.target.value })} />
      </label>
      <div className="qj-field">
        <label htmlFor={targetId}>{local ? "启动命令" : "服务地址"}</label>
        <input id={targetId} className="mono" value={draft.target} spellCheck={false}
          placeholder={local ? "例如 npx -y @playwright/mcp@latest --headless" : "https://example.com/mcp"}
          aria-invalid={!!targetError} aria-describedby={targetId + "-hint"}
          onChange={event => change({ target: event.target.value, presetId: undefined })} />
        <small id={targetId + "-hint"} role={targetError ? "alert" : undefined}>
          {targetError || (local ? "启动命令可能下载并运行程序。请确认来源，密钥请填在环境变量中。"
            : "请使用服务提供的 MCP 地址。令牌请填在请求头中。")}
        </small>
      </div>
      <Credentials local={local} rows={draft.credentials} change={credentials => change({ credentials })}
        error={"error" in validation && validation.field === "credentials" ? validation.error : undefined} />
      <details className="qj-feature-more">
        <summary><ChevronDown size={14} />连接选项</summary>
        {local && <>
          <label className="qj-field">
            <span>工作目录</span>
            <input value={draft.cwd} className="mono" placeholder="使用默认目录"
              onChange={event => change({ cwd: event.target.value })} />
          </label>
          <label className="qj-option">
            <input type="checkbox" checked={draft.inheritEnvironment}
              onChange={event => change({ inheritEnvironment: event.target.checked })} />
            允许读取完整的系统环境变量，可能包含密钥
          </label>
        </>}
        <label className="qj-option">
          <input type="checkbox" checked={draft.trustedReadOnly}
            onChange={event => change({ trustedReadOnly: event.target.checked })} />
          信任此服务为只读，跳过部分工具调用确认
        </label>
      </details>
      {reuseCheck && <label className="qj-option">
        <input type="checkbox" checked={reuse} onChange={event => setReuse(event.target.checked)} />
        我已核对新的连接目标，允许继续使用已保存的{local ? "环境变量" : "请求头"}
      </label>}
      {persist.failed && <span role="alert">保存失败，已保留连接信息，请重试。</span>}
      <div className="qj-form-footer">
        <small>{!active ? "服务已停用，保存后不会连接。"
          : initial ? "保存后会重新连接。" : local ? "确认后将运行上方命令。" : "确认后将连接到该地址。"}</small>
        {onCancel ? <button type="button" className="secondary-button" onClick={onCancel}>取消</button>
          : dirty && <button type="button" className="secondary-button" onClick={() => reset()}>清空</button>}
        <button type="button" className="primary-button" disabled={!dirty || !!replacement || "error" in validation || (reuseCheck && !reuse)}
          onClick={() => {
            if ("server" in validation) {
              void persist.save(() => onSave(validation.server)).then(ok => { if (ok) reset(); });
            }
          }}>{persist.saving ? "正在保存…" : initial ? "保存修改" : active ? "添加并连接" : "添加服务"}</button>
      </div>
    </fieldset>
  );
}

export function McpAddServerSection(props: EditorProps) {
  const [transport, setTransport] = useState<ServerDraft["transport"]>(props.initial?.transport ?? "stdio");
  return (
    <section className="qj-connection-form">
      <div className="qj-connection-heading">
        <h3>{props.initial ? "编辑服务" : "添加服务"}</h3>
        {!props.initial && <div className="settings-segmented" role="group" aria-label="连接方式">
          {(["stdio", "http"] as const).map(mode => (
            <button key={mode} type="button" data-transport-choice={mode} data-settings-field={"transport-" + mode} className={transport === mode ? "active" : ""}
              aria-pressed={transport === mode} onClick={() => setTransport(mode)}>
              {transport === mode && <span className="settings-segmented-thumb" />}
              <span>{mode === "stdio" ? "本地程序" : "远程地址"}</span>
            </button>
          ))}
        </div>}
      </div>
      {/* Keep drafts separate so local variables cannot become HTTP headers or vice versa. */}
      {(["stdio", "http"] as const).map(mode => (!props.initial || mode === transport) && (
        <div key={mode} hidden={mode !== transport} data-transport-draft={mode}>
          <ConnectionForm {...props} transport={mode} />
        </div>
      ))}
    </section>
  );
}
