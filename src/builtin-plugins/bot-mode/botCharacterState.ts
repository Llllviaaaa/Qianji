/**
 * The companion's poke reaction, the hover preview it shares with the Hero deck, and the pointer
 * gaze math (`botCharacterState.ts`).
 */
import type { PointerEvent } from "react";
import {
  patchBotUi,
  type BotActionId,
  type BotExpressionId,
} from "./botUiAtoms";
import {
  hoveredHeroTaskStore,
  setHoveredHeroTaskPreview,
  useHoveredHeroTaskPreview,
  type HoveredHeroTaskPreview,
} from "./botTaskChoreographer";

export {
  hoveredHeroTaskStore,
  setHoveredHeroTaskPreview,
  useHoveredHeroTaskPreview,
  type HoveredHeroTaskPreview,
};

export const EXPRESSION_LABELS: Readonly<Record<BotExpressionId, string>> = {
  calm: "恬静",
  happy: "开心",
  focused: "专注",
  patrol: "巡检",
  curious: "好奇",
  sleepy: "小憩",
};

export const ACTION_LABELS: Readonly<Record<BotActionId, string>> = {
  idle: "守候",
  wave: "招呼",
  nod: "倾听",
  think: "思考",
  scan: "巡检",
  celebrate: "欢欣",
};

let lastPokeTs = 0;
let recentPokeCombo = 0;

export function triggerCharacterPoke(currentNonce: number): void {
  const now = Date.now();
  recentPokeCombo = now - lastPokeTs < 4000 ? recentPokeCombo + 1 : 1;
  lastPokeTs = now;
  const isCombo = recentPokeCombo >= 3;
  patchBotUi({
    characterMoodMode: "manual",
    characterExpression: "happy",
    characterAction: isCombo ? "celebrate" : "wave",
    characterSpeech: null,
    characterBurstNonce: currentNonce + 1,
  });
}

let pendingGazeRaf: number | null = null;

export function applyStageGazeMove(clientX: number, clientY: number, stageEl: HTMLElement): void {
  if (typeof window === "undefined") return;
  const targets = stageEl.querySelectorAll<HTMLElement>(
    '[data-testid="bot-character-stage"], [data-testid="bot-hero-character"]',
  );
  if (targets.length === 0) return;
  if (pendingGazeRaf !== null) return;
  pendingGazeRaf = window.requestAnimationFrame(() => {
    pendingGazeRaf = null;
    targets.forEach((target) => {
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const nx = Math.max(-1, Math.min(1, (clientX - cx) / Math.max(window.innerWidth * 0.45, 320)));
      const ny = Math.max(-1, Math.min(1, (clientY - cy) / Math.max(window.innerHeight * 0.45, 280)));
      target.style.setProperty("--look-x", nx.toFixed(3));
      target.style.setProperty("--look-y", ny.toFixed(3));
    });
  });
}

export function applyGazePointerMove(event: PointerEvent<HTMLElement>): void {
  const rect = event.currentTarget.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1));
  const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1));
  event.currentTarget.style.setProperty("--look-x", nx.toFixed(3));
  event.currentTarget.style.setProperty("--look-y", ny.toFixed(3));
}

export function resetGazePointer(event: PointerEvent<HTMLElement>): void {
  event.currentTarget.style.setProperty("--look-x", "0");
  event.currentTarget.style.setProperty("--look-y", "0");
}
