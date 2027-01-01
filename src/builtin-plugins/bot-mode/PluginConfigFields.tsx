/** Shared by Bot connector dialogs and the app's feature preferences. No RPC or store dependency. */
import { useState, type ChangeEvent, type InputHTMLAttributes } from "react";

export interface JsonSchemaProperty {
  type?: string | readonly string[];
  title?: string;
  description?: string;
  default?: unknown;
  enum?: readonly (string | number | boolean)[];
  enumNames?: readonly string[];
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  format?: string;
  writeOnly?: boolean;
  examples?: readonly unknown[];
  minLength?: number;
  maxLength?: number;
}

export interface PluginConfigSchemaFormProps {
  pluginId: string;
  schema: Record<string, unknown>;
  value: Record<string, unknown>;
  disabled?: boolean;
  showErrors?: boolean;
  pickDirectory?: () => Promise<string | null>;
  onChange: (next: Record<string, unknown>) => void;
}

function primaryType(prop: JsonSchemaProperty) {
  return Array.isArray(prop.type) ? prop.type.find(type => type !== "null") : prop.type;
}

function fields(schema?: Record<string, unknown>): [string, JsonSchemaProperty][] {
  const props = schema?.properties;
  if (!props || typeof props !== "object" || Array.isArray(props)) return [];
  const rows: [string, JsonSchemaProperty][] = [];
  for (const [key, raw] of Object.entries(props)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const prop = raw as JsonSchemaProperty;
    if (Array.isArray(prop.enum) && prop.enum.length
      ? prop.enum.every(item => ["string", "number", "boolean"].includes(typeof item))
      : ["number", "integer", "boolean", "string"].includes(primaryType(prop))) {
      rows.push([key, prop]);
    }
  }
  return rows;
}

export function hasRenderableConfigSchema(schema?: Record<string, unknown>): boolean {
  return fields(schema).length > 0;
}

function isPrivate(key: string, prop?: JsonSchemaProperty) {
  return prop?.writeOnly === true || prop?.format === "password"
    || /password|secret|token|api[_-]?key|private[_-]?key|credential|authorization|cookie|auth[_-]?code/i.test(key);
}

/** Require a deliberate reveal before placing sensitive values in a plain-text editor. */
export function hasPrivateConfig(schema: Record<string, unknown> | undefined, config: Record<string, unknown>) {
  const pending: [unknown, unknown][] = [[config, schema]];
  while (pending.length > 0) {
    const [value, spec] = pending.pop() ?? [];
    if (!value || typeof value !== "object") continue;
    const shape = spec && typeof spec === "object" ? spec as Record<string, unknown> : {};
    const props = shape.properties && typeof shape.properties === "object"
      ? shape.properties as Record<string, unknown> : {};
    for (const [key, child] of Object.entries(value)) {
      if (!child) continue;
      const desc = Array.isArray(value) ? shape.items : props[key];
      if (isPrivate(key, desc as JsonSchemaProperty | undefined)) return true;
      if (typeof child === "object") pending.push([child, desc]);
    }
  }
  return false;
}

function titleOf(key: string, prop: JsonSchemaProperty): string {
  if (typeof prop.title === "string" && prop.title.trim()) return prop.title.trim();
  return key.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").replace(/^[a-z]/, c => c.toUpperCase());
}

function numericHint(prop: JsonSchemaProperty, secret: boolean) {
  const lower = typeof prop.exclusiveMinimum === "number" ? "大于 " + prop.exclusiveMinimum :
    typeof prop.minimum === "number" ? "最小 " + prop.minimum : "";
  const upper = typeof prop.maximum === "number" ? "最大 " + prop.maximum : "";
  const range = lower && upper && typeof prop.exclusiveMinimum !== "number"
    ? `可填 ${prop.minimum} 至 ${prop.maximum}` : [lower, upper].filter(Boolean).join("，");
  const initial = !secret && typeof prop.default === "number" ? "默认 " + prop.default : "";
  return [range, initial].filter(Boolean).join("，");
}

const optionLabels = new Map([
  ["standard", "标准"], ["strict", "严格"], ["paranoid", "最严格"],
  ["auto", "自动"], ["always", "始终"], ["never", "从不"], ["off", "关闭"], ["on", "开启"],
]);

function optionTitle(prop: JsonSchemaProperty, option: string | boolean | number, index: number) {
  const label = Array.isArray(prop.enumNames) ? prop.enumNames[index] : undefined;
  if (typeof label === "string" && label.trim()) return label;
  const translated = typeof option === "string" && optionLabels.get(option);
  return translated ? `${translated}（${option}）` : String(option);
}

function fieldError(prop: JsonSchemaProperty, value: unknown, required: boolean): string | undefined {
  if (value === undefined) return required ? "请填写此项" : undefined;
  if (value === null && Array.isArray(prop.type) && prop.type.includes("null")) return;
  if (Array.isArray(prop.enum) && prop.enum.length) {
    return prop.enum.includes(value) ? undefined : "请重新选择一个选项";
  }
  const type = primaryType(prop);
  if (type === "number" || type === "integer") {
    if (typeof value !== "number" || !Number.isFinite(value)) return "请输入数字";
    if (type === "integer" && !Number.isInteger(value)) return "请输入整数";
    if (typeof prop.minimum === "number" && value < prop.minimum) return "不能小于 " + prop.minimum;
    if (typeof prop.exclusiveMinimum === "number" && value <= prop.exclusiveMinimum) return "需要大于 " + prop.exclusiveMinimum;
    if (typeof prop.maximum === "number" && value > prop.maximum) return "不能大于 " + prop.maximum;
  }
  if (type === "boolean" && typeof value !== "boolean") return "请选择开关状态";
  if (type === "string") {
    if (typeof value !== "string") return "请填写文本";
    if (typeof prop.minLength === "number" && [...value].length < prop.minLength) return "至少填写 " + prop.minLength + " 个字符";
    if (required && value.trim() === "") return "请填写此项";
    if (typeof prop.maxLength === "number" && [...value].length > prop.maxLength) return "最多填写 " + prop.maxLength + " 个字符";
    if (prop.format === "uri" && value && !URL.canParse(value)) return "请输入完整地址";
  }
}

function describeFields(schema: Record<string, unknown>, value: Record<string, unknown>) {
  return fields(schema).map(([key, prop]) => {
    const current = Object.hasOwn(value, key) ? value[key] : prop.default;
    const required = Array.isArray(schema.required) && schema.required.includes(key);
    return { key, prop, current, required, label: titleOf(key, prop), error: fieldError(prop, current, required) };
  });
}

export function configProblem(schema: Record<string, unknown> | undefined, value: Record<string, unknown>) {
  const invalid = schema && describeFields(schema, value).find(item => item.error);
  return invalid ? `${invalid.label}，${invalid.error}` : undefined;
}

function DirectoryInput({ control, label, text, sample, pick, update }: {
  control: InputHTMLAttributes<HTMLInputElement>;
  label: string;
  text: string;
  sample?: string;
  pick: () => Promise<string | null>;
  update: (next: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const choose = async () => {
    setSelecting(true);
    setFailed(false);
    try {
      const path = await pick();
      if (path) update(path);
    } catch {
      setFailed(true);
    } finally {
      setSelecting(false);
    }
  };
  return (
    <>
      <div className="qj-directory-input">
        <input {...control} type="text" value={text} spellCheck={false} autoComplete="off"
          placeholder={sample ?? "选择目录或粘贴完整路径"} onChange={event => {
            setFailed(false);
            update(event.target.value);
          }} />
        <button type="button" className="secondary-button" disabled={control.disabled || selecting}
          aria-label={"为" + label + "选择目录"} onClick={() => void choose()}>选择目录</button>
      </div>
      {failed && <small role="alert">无法打开目录选择器，请手动填写路径。</small>}
    </>
  );
}

export function PluginConfigSchemaForm({
  pluginId, schema, value, disabled = false, showErrors = true, pickDirectory, onChange,
}: PluginConfigSchemaFormProps) {
  const rows = describeFields(schema, value);
  if (!rows.length) return null;
  return (
    <div className="plugin-schema-form" data-testid={`plugin-schema-form-${pluginId}`}>
      {rows.map(({ key, prop, current, required, label, error: problem }) => {
        const error = showErrors ? problem : undefined;
        const id = `plugin-schema-${pluginId}-${key}`;
        const type = primaryType(prop);
        const options = Array.isArray(prop.enum) && prop.enum.length ? prop.enum : undefined;
        const numeric = type === "number" || type === "integer";
        const secret = isPrivate(key, prop);
        const description = typeof prop.description === "string" ? prop.description.trim() : "";
        const hint = description || (numeric && !options ? numericHint(prop, secret) : "");
        // Older extensions describe a line-oriented value in the label but only declare "string".
        const lines = /每行一个|一行一个|每行一项|one .{0,24}per line/i.test(label + " " + hint);
        const multiline = !secret && (prop.format === "textarea" || lines ||
          (typeof prop.default === "string" && prop.default.includes("\n")));
        const directory = !secret && !multiline && type === "string" && !!pickDirectory &&
          (prop.format === "directory" || /^(directory|folder|folderPath)$/i.test(key));
        const long = !options && type === "string" && (multiline || directory || prop.format === "uri" ||
          (typeof prop.maxLength === "number" && prop.maxLength >= 1024));
        const update = (next: unknown) => onChange({ ...value, [key]: next });
        const sample = !secret && Array.isArray(prop.examples) && typeof prop.examples[0] === "string"
          ? prop.examples[0] : undefined;
        const control = {
          id, disabled, "data-settings-field": key, "aria-invalid": error ? true : undefined,
          "aria-describedby": error || hint ? id + "-hint" : undefined,
          "aria-required": required || undefined,
        };
        const text = typeof current === "string" ? current : "";
        const index = options?.indexOf(current) ?? -1;
        return (
          <div key={key} data-config-key={key} className={`plugin-schema-field${long ? " is-wide" : ""}`}>
            <div className="plugin-schema-copy">
              <label htmlFor={id}>{label}{required && <span>必填</span>}</label>
              {(hint || error) && <small id={id + "-hint"}>
                {hint}
                {error && <strong role="alert">{error}</strong>}
              </small>}
            </div>
            {options ? (
              <select {...control} value={String(index)} onChange={event => {
                const selected = options[Number(event.target.value)];
                if (selected !== undefined) update(selected);
              }}>
                {index < 0 && <option value="-1" disabled>请选择</option>}
                {options.map((option, i) => <option key={i} value={String(i)}>
                  {optionTitle(prop, option, i)}
                </option>)}
              </select>
            ) : type === "boolean" ? (
              <input {...control} type="checkbox" role="switch" checked={current === true}
                onChange={event => update(event.target.checked)} />
            ) : numeric ? (
              // React preserves a partially typed decimal (e.g. 7.0) when the controlled value is numeric.
              <input {...control} type="number" step={type === "integer" ? 1 : "any"}
                min={prop.minimum} max={prop.maximum}
                value={typeof current === "number" && Number.isFinite(current) ? current : ""}
                onChange={(event: ChangeEvent<HTMLInputElement>) => {
                  const raw = event.target.value;
                  update(raw.trim() ? Number(raw) : "");
                }} />
            ) : directory && pickDirectory ? (
              <DirectoryInput control={control} label={label} text={text} sample={sample} pick={pickDirectory} update={update} />
            ) : multiline ? (
              <textarea {...control} rows={4} placeholder={sample} value={text}
                onChange={event => update(event.target.value)} />
            ) : (
              <input {...control} type={secret ? "password" : "text"} autoComplete={secret ? "new-password" : "off"}
                value={text} placeholder={sample} onChange={event => update(event.target.value)} />
            )}
          </div>
        );
      })}
    </div>
  );
}
