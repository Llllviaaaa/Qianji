/**
 * The Bot composer's two pickers (`BotComposerPickers.tsx`): which model this
 * Bot answers with, and how far the chat may go on its own. They sit in the
 * composer, as they do in the Agent's, instead of in the page header.
 *
 * They reuse the Agent composer's chip and menu classes so both composers read
 * as one control family; the Bot keeps its own model routing (`modelConfig`).
 */
import { useRef, useState, type ReactElement } from "react";
import { Check, ChevronDown, CircleCheck, Settings2 } from "lucide-react";
import type { SessionServiceSnapshot } from "@qianji/client";
import type { PermissionModeName } from "@qianji/protocol";
import { useDismissMenu } from "./useDismissMenu";

type BotCatalogModel = SessionServiceSnapshot["availableModels"][number];

export const BOT_PERMISSION_OPTIONS: ReadonlyArray<{
  readonly value: PermissionModeName;
  readonly label: string;
  readonly description: string;
}> = [
  { value: "read-only", label: "只读", description: "可检查文件，不能修改或执行交互操作" },
  { value: "ask", label: "先询问", description: "写入文件和执行命令前请求确认" },
  { value: "workspace-write", label: "工作区写入", description: "可修改当前工作区，命令仍按规则确认" },
  { value: "full-access", label: "完全访问", description: "允许修改文件并执行命令，不再逐项确认" },
];

export function BotComposerModelPicker(props: {
  readonly modelLabel?: string;
  readonly availableModels?: readonly BotCatalogModel[];
  readonly selectedPrimaryKey: string;
  readonly defaultModelLabel?: string;
  readonly onSelectPrimaryModel?: (next: { provider: string; model: string } | null) => void;
  readonly onOpenModels?: () => void;
}): ReactElement | null {
  const {
    modelLabel,
    availableModels = [],
    selectedPrimaryKey,
    defaultModelLabel,
    onSelectPrimaryModel,
    onOpenModels,
  } = props;
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  useDismissMenu(open, anchorRef, () => setOpen(false));

  const canPick = availableModels.length > 0 && onSelectPrimaryModel !== undefined;
  if (!canPick && onOpenModels === undefined) return null;

  return (
    <div ref={anchorRef} className="model-picker-wrap qj-bot-model-anchor">
      <button
        type="button"
        className={`model-combo${open ? " active" : ""}`}
        data-testid="bot-composer-model-btn"
        aria-haspopup={canPick ? "listbox" : undefined}
        aria-expanded={canPick ? open : undefined}
        title="切换当前分身对话模型或管理 API 密钥"
        onClick={() => (canPick ? setOpen((prev) => !prev) : onOpenModels?.())}
      >
        <span className="model-combo-text">{modelLabel || "配置模型"}</span>
        {canPick && <ChevronDown size={12} strokeWidth={1.75} aria-hidden="true" />}
      </button>

      {open && canPick && (
        <div
          className="qj-bot-model-popover"
          data-testid="bot-composer-model-menu"
          role="listbox"
          aria-label="切换分身对话模型"
        >
          <div className="qj-bot-model-popover-scroll">
            <button
              type="button"
              role="option"
              aria-selected={selectedPrimaryKey === ""}
              data-testid="bot-model-opt-default"
              className={`qj-bot-model-opt${selectedPrimaryKey === "" ? " active" : ""}`}
              onClick={() => {
                setOpen(false);
                onSelectPrimaryModel(null);
              }}
            >
              <div className="qj-bot-model-opt-copy">
                <span className="qj-bot-model-opt-name">跟随默认模型</span>
                {defaultModelLabel && <span className="qj-bot-model-opt-sub">{defaultModelLabel}</span>}
              </div>
              {selectedPrimaryKey === "" && <Check size={14} strokeWidth={2.1} />}
            </button>

            {availableModels.map((m) => {
              const key = `${m.provider}::${m.id}`;
              const isSelected = selectedPrimaryKey === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-testid={`bot-model-opt-${m.provider}-${m.id}`}
                  className={`qj-bot-model-opt${isSelected ? " active" : ""}`}
                  onClick={() => {
                    setOpen(false);
                    onSelectPrimaryModel({ provider: m.provider, model: m.id });
                  }}
                >
                  <div className="qj-bot-model-opt-copy">
                    <span className="qj-bot-model-opt-name">{m.name || m.id}</span>
                    <span className="qj-bot-model-opt-sub">{m.provider}</span>
                  </div>
                  {isSelected && <Check size={14} strokeWidth={2.1} />}
                </button>
              );
            })}
          </div>

          {onOpenModels && (
            <div className="qj-bot-model-popover-foot">
              <button
                type="button"
                data-testid="bot-composer-open-model-settings"
                className="qj-bot-model-settings-btn"
                onClick={() => {
                  setOpen(false);
                  onOpenModels();
                }}
              >
                <Settings2 size={13} strokeWidth={1.85} />
                <span>管理供应商与 API 密钥…</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function BotComposerPermissionPicker(props: {
  readonly mode: PermissionModeName;
  readonly disabled?: boolean;
  readonly onChange: (mode: PermissionModeName) => void;
}): ReactElement {
  const { mode, disabled = false, onChange } = props;
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  useDismissMenu(open, anchorRef, () => setOpen(false));
  const active = BOT_PERMISSION_OPTIONS.find((option) => option.value === mode) ?? BOT_PERMISSION_OPTIONS[1];

  return (
    <div ref={anchorRef} className="permission-context-wrap">
      <button
        type="button"
        className={`chip chip-permission${open ? " active" : ""}`}
        data-testid="bot-composer-permission-btn"
        title={`权限模式：${active?.label ?? ""} · ${active?.description ?? ""}`}
        aria-label={`权限模式：${active?.label ?? ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
      >
        <CircleCheck size={13} strokeWidth={1.75} />
        <span>{active?.label}</span>
        <ChevronDown size={11} strokeWidth={1.75} />
      </button>
      {open && (
        <div className="permission-menu" role="menu" aria-label="权限模式">
          <div className="permission-menu-heading">执行权限</div>
          {BOT_PERMISSION_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="menuitemradio"
              aria-checked={mode === option.value}
              className={mode === option.value ? "active" : ""}
              onClick={() => {
                setOpen(false);
                onChange(option.value);
              }}
            >
              <div className="permission-menu-copy">
                <strong>{option.label}</strong>
                <small>{option.description}</small>
              </div>
              {mode === option.value && <Check size={14} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
