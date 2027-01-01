import { PluginConfigSchemaForm, type PluginConfigSchemaFormProps } from "./PluginConfigSchemaForm";

type Group = readonly [label: string, keys: readonly string[]];
const groups: Record<string, readonly Group[]> = {
  "smart-rewind": [
    ["返回之前的消息", ["defaultMode", "protectDraft"]],
    ["回退与快捷键", ["instantWhenClean", "showUndoBanner", "doubleEscShortcut"]],
  ],
  "code-review": [
    ["检查范围", ["defaultScope", "fileLimit", "skipGenerated"]],
    ["反馈内容", ["strictSeverityFilter", "suggestFixes", "checkTests"]],
    ["上下文用量", ["maxDiffChars"]],
  ],
  "web-preview": [
    ["打开预览", ["defaultPreviewUrl", "openTarget", "rememberPage"]],
    ["查看效果", ["previewWidth", "refreshOnSave"]],
  ],
  "side-chat": [
    ["打开侧边对话", ["openPosition", "modelChoice", "quoteSelection"]],
    ["对话记录", ["keepDraft", "bringBack"]],
    ["快捷键", ["enableShortcut"]],
  ],
};

/** Group existing fields only. New schema keys remain visible without an editor update. */
export function SettingsGroups({ builtin, ...props }: PluginConfigSchemaFormProps & { builtin: boolean }) {
  const layout = builtin ? groups[props.pluginId] : undefined;
  if (!layout || !props.schema.properties) return <PluginConfigSchemaForm {...props} />;
  const properties = props.schema.properties as Record<string, unknown>;
  const remainder = Object.keys(properties).filter(key => !layout.some(([, keys]) => keys.includes(key)));
  const sections: readonly Group[] = [...layout, ["其他选项", remainder]];
  return <div className="qj-feature-groups">
    {sections.map(([name, fields]) => {
      const keys = fields.filter(key => Object.hasOwn(properties, key));
      if (!keys.length) return null;
      const subset = Object.fromEntries(keys.map(key => [key, properties[key]]));
      return <section key={name}>
        <h2>{name}</h2>
        <PluginConfigSchemaForm {...props} schema={{ ...props.schema, properties: subset }} />
      </section>;
    })}
  </div>;
}
