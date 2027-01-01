import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { ModelInfo } from "../types";
import { useAppStore } from "../store";
import {
  customThinkingLevelsForModel,
  effectiveThinkingLevel,
  modelThinkingKey,
  normalizeThinkingLevelId,
  resolveThinkingLevels,
  thinkingLabel,
  withModelCustomThinkingLevels,
} from "../lib/thinkingLevels";
import { ModelPickerMenu } from "./models/ModelPickerMenu";

interface ModelPickerProps {
  model: ModelInfo | null;
  models: ModelInfo[];
  thinkingLevel: string;
  /** Levels Pi reported for the active runtime; may be empty before a runtime exists. */
  thinkingLevels: string[];
  disabled?: boolean;
  isSwitchingModel?: boolean;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onManage?: () => void;
  onModelChange: (model: ModelInfo) => void;
  onThinkingChange: (level: string) => void;
}

/**
 * Composer model + thinking-level picker. Layout follows Vetta's selector: search on top,
 * one "思考等级" row that flies out the level list, then single-line models grouped by provider.
 * The thinking row is hidden for models that cannot reason, so the header and the options never disagree.
 */
export function ModelPicker({
  model,
  models,
  thinkingLevel,
  thinkingLevels,
  disabled = false,
  isSwitchingModel = false,
  open,
  onToggle,
  onClose,
  onManage,
  onModelChange,
  onThinkingChange,
}: ModelPickerProps) {
  const settings = useAppStore((state) => state.settings);
  const saveSettings = useAppStore((state) => state.saveSettings);
  const [localCustomByModel, setLocalCustomByModel] = useState<Record<string, string[]>>({});
  const activeModelKey = model ? modelThinkingKey(model.provider, model.id) : "";

  const customLevels = useMemo(() => {
    if (!model) return [];
    const merged = new Set<string>(customThinkingLevelsForModel(settings, model.provider, model.id));
    for (const item of localCustomByModel[activeModelKey] ?? []) merged.add(item);
    return [...merged];
  }, [activeModelKey, localCustomByModel, model, settings]);

  const baseLevels = useMemo(
    () => new Set(resolveThinkingLevels(thinkingLevels, model, null)),
    [model, thinkingLevels],
  );
  const levels = useMemo(
    () => resolveThinkingLevels(thinkingLevels, model, customLevels),
    [customLevels, model, thinkingLevels],
  );
  const removableCustomLevels = useMemo(() => {
    const set = new Set<string>();
    for (const item of customLevels) {
      if (!baseLevels.has(item)) set.add(item);
    }
    return set;
  }, [baseLevels, customLevels]);

  const currentLevel = effectiveThinkingLevel(thinkingLevel, levels);
  const modelName = model ? (model.name || model.id) : null;

  const handleAddCustomLevel = (raw: string) => {
    const normalized = normalizeThinkingLevelId(raw);
    if (!normalized || !model) return;
    setLocalCustomByModel((prev) => {
      const existing = prev[activeModelKey] ?? [];
      if (existing.includes(normalized)) return prev;
      return { ...prev, [activeModelKey]: [...existing, normalized] };
    });
    const latestSettings = useAppStore.getState().settings;
    if (latestSettings) {
      const existing = customThinkingLevelsForModel(latestSettings, model.provider, model.id);
      if (!existing.includes(normalized)) {
        void saveSettings(
          withModelCustomThinkingLevels(latestSettings, model.provider, model.id, [...existing, normalized]),
        );
      }
    }
    onClose();
    if (normalized !== currentLevel) {
      onThinkingChange(normalized);
    }
  };

  const handleRemoveCustomLevel = (target: string) => {
    if (!model) return;
    setLocalCustomByModel((prev) => {
      const existing = prev[activeModelKey];
      if (!existing) return prev;
      return { ...prev, [activeModelKey]: existing.filter((item) => item !== target) };
    });
    const latestSettings = useAppStore.getState().settings;
    if (latestSettings) {
      const existing = customThinkingLevelsForModel(latestSettings, model.provider, model.id);
      void saveSettings(
        withModelCustomThinkingLevels(
          latestSettings,
          model.provider,
          model.id,
          existing.filter((item) => item !== target),
        ),
      );
    }
    if (currentLevel === target) {
      const remaining = levels.filter((item) => item !== target);
      const fallback = remaining.includes("medium")
        ? "medium"
        : remaining.find((item) => item !== "off") ?? "off";
      onThinkingChange(fallback);
    }
  };

  return (
    <div className="model-picker-wrap">
      <button
        type="button"
        className={`model-combo ${open ? "active" : ""} ${isSwitchingModel ? "switching" : ""}`}
        title={isSwitchingModel ? "正在确认模型切换" : model ? `${model.provider}/${model.id}` : "选择模型"}
        disabled={disabled || (!onManage && models.length === 0)}
        data-needs-choice={!model && models.length > 0 && !isSwitchingModel || undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={!models.length && onManage ? onManage : onToggle}
      >
        <span className="model-combo-text">{modelName ?? (models.length ? "选择模型" : onManage ? "设置模型" : "模型")}</span>
        {modelName && currentLevel && currentLevel !== "off" && (
          <span className="model-combo-level">{thinkingLabel(currentLevel)}</span>
        )}
        <ChevronDown size={12} strokeWidth={1.75} />
      </button>
      {open && (
        <ModelPickerMenu
          model={model}
          models={models}
          levels={levels}
          removableCustomLevels={removableCustomLevels}
          currentLevel={currentLevel}
          onClose={onClose}
          onManage={onManage}
          onModelChange={onModelChange}
          onThinkingChange={onThinkingChange}
          onAddCustomLevel={handleAddCustomLevel}
          onRemoveCustomLevel={handleRemoveCustomLevel}
        />
      )}
    </div>
  );
}
