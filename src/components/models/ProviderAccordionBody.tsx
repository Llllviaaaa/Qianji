import { useState, type FormEvent } from "react";
import {
  CircleAlert,
  CircleCheck,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  Pencil,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import type { ProviderSummary } from "../../lib/harnessProviders";
import {
  canDisconnect,
  credentialSourceText,
  formatTokenCount,
  modelKey,
} from "../../lib/modelProviders";
import type { AppSettings, ModelProviderConfig } from "../../types";
import { Toggle, type CheckState } from "./modelPageHelpers";
import { ModelThinkingBadgeControl } from "./ModelThinkingBadgeControl";

export function ProviderAccordionBody({
  provider,
  custom,
  config,
  form,
  connecting,
  check,
  hidden,
  onConnect,
  onDisconnect,
  onCheck,
  onVisibility,
  onModelThinkingChange,
  onModelCustomLevelsChange,
  onEdit,
  onDelete,
}: {
  provider: ProviderSummary;
  custom: boolean;
  config: ModelProviderConfig | undefined;
  form: AppSettings;
  connecting: boolean;
  check: CheckState | null;
  hidden: ReadonlySet<string>;
  onConnect: (apiKey: string) => Promise<boolean>;
  onDisconnect: () => void;
  onCheck: () => void;
  onVisibility: (modelIds: readonly string[], visible: boolean) => void;
  onModelThinkingChange: (modelId: string, level: string) => void;
  onModelCustomLevelsChange: (modelId: string, levels: readonly string[], nextSelected?: string) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [replacingKey, setReplacingKey] = useState(false);

  const effectiveUrl = config?.baseUrl || provider.baseUrl || "";

  return (
    <div className="models-acc-drawer">
      {check && check.status !== "checking" && (
        <div className={`models-check-banner ${check.status}`} role={check.status === "error" ? "alert" : "status"}>
          <div className="models-check-banner-head">
            {check.status === "ok" ? <CircleCheck size={14} /> : <CircleAlert size={14} />}
            <span>{check.message}</span>
            {check.status === "error" && check.httpStatus !== undefined && (
              <code className="models-check-pill">HTTP {check.httpStatus}</code>
            )}
          </div>
        </div>
      )}

      {!replacingKey ? (
        <div className="models-connected-bar">
          <div className="models-connected-info">
            {provider.configured && <span className="models-masked-key">••••••••••••••••••••</span>}
            <small>{provider.configured ? credentialSourceText(provider) : "未设密钥，可直接测试免密钥服务"}</small>
          </div>
          <div className="models-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={connecting || check?.status === "checking"}
              onClick={onCheck}
            >
              {check?.status === "checking" ? <LoaderCircle size={13} className="spinner-icon" /> : <CircleCheck size={13} />}
              <span>{check?.status === "checking" ? "检测中…" : "测试连接"}</span>
            </button>
            {provider.keySource !== "environment" && (
              <button type="button" className="secondary-button" disabled={connecting} onClick={() => setReplacingKey(true)}>
                <span>{provider.configured ? "更换密钥" : "添加密钥"}</span>
              </button>
            )}
            {custom && config && (
              <button type="button" className="secondary-button" disabled={connecting} onClick={onEdit}>
                <Pencil size={12} />
                <span>管理</span>
              </button>
            )}
            {canDisconnect(provider) && (
              <button type="button" className="secondary-button danger" disabled={connecting} onClick={onDisconnect}>
                <span>断开</span>
              </button>
            )}
            {custom && config && (
              <button type="button" className="icon-button" disabled={connecting} onClick={onDelete} title="移除提供商">
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>
      ) : (
        <ConnectForm
          key={JSON.stringify([provider.id, config?.api, effectiveUrl])}
          busy={connecting}
          providerName={provider.name}
          onConnect={async apiKey => {
            if (await onConnect(apiKey)) setReplacingKey(false);
          }}
          onCancelReplace={() => setReplacingKey(false)}
        />
      )}

      {effectiveUrl && (
        <div className="models-drawer-meta-bar">
          <span className="models-endpoint-inline">
            端点：<code>{effectiveUrl}</code>
          </span>
          {custom && config && (
            <button type="button" className="models-subtle-link" disabled={connecting} onClick={onEdit}>
              <SlidersHorizontal size={12} />
              <span>编辑地址与模型</span>
            </button>
          )}
        </div>
      )}

      {provider.models.length > 0 && (
        <div className="models-mini-list">
          {provider.models.map((model) => {
            const visible = !hidden.has(modelKey(provider.id, model.id));
            const ctxBadge = formatTokenCount(model.contextWindow ?? null);
            const hasVision = model.input.includes("image");
            return (
              <div key={model.id} className={`models-mini-row ${visible ? "" : "is-muted"}`}>
                <span className="models-mini-name">
                  <strong>{model.name}</strong>
                  {model.name !== model.id && <code>{model.id}</code>}
                </span>
                <span className="models-mini-right">
                  {(ctxBadge || model.reasoning || hasVision) && (
                    <span className="models-capability-badges">
                      {ctxBadge && (
                        <span className="models-cap-pill is-ctx">上下文 {ctxBadge}</span>
                      )}
                      {model.reasoning && (
                        <ModelThinkingBadgeControl
                          providerId={provider.id}
                          model={model}
                          form={form}
                          onSelectLevel={(level) => onModelThinkingChange(model.id, level)}
                          onUpdateCustomLevels={(levels, nextSelected) =>
                            onModelCustomLevelsChange(model.id, levels, nextSelected)
                          }
                        />
                      )}
                      {hasVision && (
                        <span className="models-cap-pill is-vision">支持图片</span>
                      )}
                    </span>
                  )}
                  <Toggle
                    checked={visible}
                    label={`在模型选择器中显示 ${model.name}`}
                    onChange={(value) => onVisibility([model.id], value)}
                  />
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ConnectForm({
  busy,
  providerName,
  onConnect,
  onCancelReplace,
}: {
  busy: boolean;
  providerName: string;
  onConnect: (apiKey: string) => void;
  onCancelReplace: () => void;
}) {
  const [apiKey, setApiKey] = useState("");
  const [reveal, setReveal] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (apiKey.trim() && !busy) {
      setReveal(false);
      onConnect(apiKey.trim());
    }
  };
  return (
    <form className="models-key-row" onSubmit={submit}>
      <span className="models-key-input">
        <KeyRound size={13} />
        <input
          autoFocus
          aria-label={`${providerName} API 密钥`}
          type={reveal ? "text" : "password"}
          autoComplete="new-password"
          spellCheck={false}
          placeholder={`输入 ${providerName} API Key（如 sk-...）`}
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          disabled={busy}
        />
        {apiKey && (
          <button
            type="button"
            className="models-key-eye"
            onClick={() => setReveal((v) => !v)}
            title={reveal ? "隐藏密钥" : "显示密钥"}
          >
            {reveal ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
        )}
      </span>
      <button type="submit" className="primary-button" disabled={busy || !apiKey.trim()}>
        {busy && <LoaderCircle size={13} className="spinner-icon" />}
        <span>保存密钥</span>
      </button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancelReplace}>
        取消
      </button>
    </form>
  );
}
