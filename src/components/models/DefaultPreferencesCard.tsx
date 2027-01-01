import { useRef, useState } from "react";
import { Box, Check, ChevronDown, Search, Zap } from "lucide-react";
import type { ProviderModelSummary, ProviderSummary } from "../../lib/harnessProviders";
import { inferModelThinkingLevels, modelKey } from "../../lib/modelProviders";
import { preferredThinkingLevelForModel } from "../../lib/thinkingLevels";
import type { AppSettings } from "../../types";
import type { Update } from "./modelPageHelpers";
import { useDismissOnOutside } from "../../hooks/useDismissOnOutside";

export function DefaultPreferencesCard({
  providers,
  hidden,
  form,
  update,
}: {
  providers: ProviderSummary[];
  hidden: ReadonlySet<string>;
  form: AppSettings;
  update: Update;
}) {
  // "configured" means a key is present. Local services can work without one.
  const options = providers
    .map((provider) => ({
      provider,
      models: provider.models.filter(
        (model) => !hidden.has(modelKey(provider.id, model.id)) || (provider.id === form.provider && model.id === form.model),
      ),
    }))
    .filter((group) => group.models.length > 0);
  const task = form.quickTaskModel ?? "";
  const split = task.indexOf("/");
  const taskProvider = split > 0 ? task.slice(0, split) : "";
  const taskModel = split > 0 ? task.slice(split + 1) : "";
  const staleTask = Boolean(task && providers.length && !options.some(({ provider, models }) =>
    provider.id === taskProvider && models.some(m => m.id === taskModel)));
  const staleDefault = Boolean(form.provider && form.model && providers.length > 0 &&
    !options.some(({ provider, models }) => provider.id === form.provider && models.some(model => model.id === form.model)));

  return (
    <section className="settings-layered-section">
      <h2>默认模型</h2>
      <div className="settings-soft-card">
        <div className="setting-row">
          <span>
            <strong>新对话</strong>
            <small>已有对话继续使用上次选择的模型。</small>
            {staleDefault && <small role="status">当前目录中找不到这个模型，请重新选择或刷新目录。</small>}
          </span>
          <div>
            <ModelCombobox
              groups={options}
              providerId={form.provider}
              modelId={form.model}
              warning={staleDefault}
              onChange={(provider, model) => {
                update("provider", provider);
                update("model", model);
                const picked = options
                  .find((g) => g.provider.id === provider)
                  ?.models.find((m) => m.id === model);
                if (picked) {
                  const resolved = preferredThinkingLevelForModel(
                    picked,
                    form,
                    provider,
                    inferModelThinkingLevels(picked.id, picked.reasoning),
                  );
                  update("thinkingLevel", resolved);
                }
              }}
            />
          </div>
        </div>
        <div className="setting-row">
          <span><strong>快捷任务</strong><small>用于根据选中的文件改动生成提交说明。</small>
            {staleTask && <small role="status">此模型已隐藏或不可用，请重新选择。</small>}
          </span>
          <div><ModelCombobox task groups={options} providerId={taskProvider} modelId={taskModel}
            warning={staleTask} onChange={(provider, model) => update("quickTaskModel", provider && model ? modelKey(provider, model) : "")} /></div>
        </div>
      </div>
    </section>
  );
}

function ModelCombobox({
  task = false,
  groups,
  providerId,
  modelId,
  warning,
  onChange,
}: {
  task?: boolean;
  groups: Array<{ provider: ProviderSummary; models: ProviderModelSummary[] }>;
  providerId: string;
  modelId: string;
  warning: boolean;
  onChange: (providerId: string, modelId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  useDismissOnOutside(rootRef, open, setOpen, { nested: true });

  const needle = query.trim().toLowerCase();
  const filtered = groups
    .map((group) => ({
      ...group,
      models: group.models.filter(
        (model) =>
          !needle ||
          model.name.toLowerCase().includes(needle) ||
          model.id.toLowerCase().includes(needle) ||
          group.provider.name.toLowerCase().includes(needle),
      ),
    }))
    .filter((group) => group.models.length > 0);
  const current = groups.find((group) => group.provider.id === providerId)?.models.find((model) => model.id === modelId);
  const providerName = groups.find((group) => group.provider.id === providerId)?.provider.name ?? providerId;

  const choose = (nextProvider: string, nextModel: string) => {
    onChange(nextProvider, nextModel);
    setOpen(false);
    setQuery("");
  };

  return (
    <div className="models-combo" ref={rootRef}>
      <button
        type="button"
        className={`models-combo-trigger ${warning ? "warning" : ""}`}
        aria-label={(task ? "快捷任务" : "新对话") + "模型，" + (current?.name ?? (modelId || "跟随会话选择"))}
        title={providerName || undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {task ? <Zap size={16} /> : <Box size={16} />}
        <span>{current?.name ?? (modelId || "跟随会话选择")}</span>
        {modelId && <small>{providerName}</small>}
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="models-combo-popover" data-escape-layer>
          <label className="models-inline-search full">
            <Search size={13} />
            <input autoFocus placeholder="搜索模型或服务商…" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <div className="models-combo-scroll" role="listbox">
            {!needle && (
              <button
                type="button"
                role="option"
                aria-selected={!modelId}
                className={`models-combo-option ${!modelId ? "selected" : ""}`}
                onClick={() => choose("", "")}
              >
                <span>
                  <strong>跟随会话选择</strong>
                  <small className="plain">沿用对话输入框最近选择的模型</small>
                </span>
                {!modelId && <Check size={13} />}
              </button>
            )}
            {filtered.map((group) => (
              <section key={group.provider.id}>
                <h4>{group.provider.name}{!group.provider.configured && " · 未设密钥"}</h4>
                {group.models.map((model) => {
                  const active = group.provider.id === providerId && model.id === modelId;
                  return (
                    <button
                      key={model.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`models-combo-option ${active ? "selected" : ""}`}
                      onClick={() => choose(group.provider.id, model.id)}
                    >
                      <span>
                        <strong>{model.name}</strong>
                        <small>{model.id}</small>
                      </span>
                      {active && <Check size={13} />}
                    </button>
                  );
                })}
              </section>
            ))}
            {groups.length === 0 && <div className="models-combo-empty">请先在下方添加模型或取消隐藏</div>}
            {groups.length > 0 && filtered.length === 0 && needle && <div className="models-combo-empty">没有匹配的模型</div>}
          </div>
        </div>
      )}
    </div>
  );
}
