/** Text interpolation of the plugin's fallback canvas. */
import type { IntelligentUiStateMap } from "@qianji/protocol";

/** Zero-eval simple arithmetic/variable interpolation for declarative stats and prompt templates. */
export function interpolateWidgetText(template: string, state: IntelligentUiStateMap): string {
  return template.replace(/\{(=?)([^{}]+)\}/g, (full, _eq: string, keyRaw: string) => {
    const key = keyRaw.trim();
    if (key in state) return String(state[key]);
    return full;
  });
}
