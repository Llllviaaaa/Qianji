/**
 * Frontend Intelligent UI engine (`src/lib/intelligentUi.ts`).
 *
 * Powers Qianji's built-in `intelligent-ui` plugin with:
 * 1. Cached widget derivation for the conversation (the format itself is read by `@qianji/protocol`)
 * 2. A zero-eval, CSP-safe recursive-descent expression parser for live formulas
 * 3. A Cool-Gray Minimalist sandboxed HTML escape pod (`sandbox="allow-scripts"` + `connect-src 'none'`)
 */
import { deriveIntelligentUis, type SessionIntelligentUiSummary } from "@qianji/protocol";
import type { UiMessage } from "../types";
import {
  getCachedSessionIntelligentUi,
  messageMayContainIntelligentUi,
  setCachedSessionIntelligentUi,
} from "./intelligentUiCache";

export { messageMayContainIntelligentUi };
export const INTELLIGENT_UI_CANVAS_TAB_ID = "intelligent-ui-canvas";
export const INTELLIGENT_UI_COMPOSER_ACTION_ID = "intelligent-ui-trigger";

export * from "./intelligentUiFormula";
export * from "./intelligentUiSandbox";
export {
  INTELLIGENT_UI_FENCE_LANGUAGE,
  buildInitialWidgetState,
  coerceStateMap,
  parseDeclarativeSpec,
  parseIntelligentUiFence,
  type IntelligentUiArtifact,
  type IntelligentUiBlock,
  type IntelligentUiChartDatum,
  type IntelligentUiChecklistItem,
  type IntelligentUiControlItem,
  type IntelligentUiDeclarativeSpec,
  type IntelligentUiEngine,
  type IntelligentUiStateMap,
  type IntelligentUiStateValue,
  type IntelligentUiStatItem,
  type IntelligentUiTableColumn,
  type IntelligentUiVersionGroup,
  type SessionIntelligentUiSummary,
  type TurnWidgetRef,
} from "@qianji/protocol";

export function deriveSessionIntelligentUis(messages: readonly UiMessage[]): SessionIntelligentUiSummary {
  const cached = getCachedSessionIntelligentUi(messages);
  if (cached) return cached;
  const summary = deriveIntelligentUis(messages);
  setCachedSessionIntelligentUi(messages, summary);
  return summary;
}
