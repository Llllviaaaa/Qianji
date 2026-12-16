/**
 * The companion on the Bot's stage (`BotCharacterRig`): the Halfbeat comet, or the picture the
 * user uploaded, at stage size. What the comet shows follows the task phase the choreographer
 * resolved; the stage's own attributes (`data-expression`, `data-action`, `data-task-phase`)
 * stay the way tests and styles read them.
 */
import type { ReactElement } from "react";
import type { BotAvatarPresetId } from "@qianji/protocol";
import { BotCompanionAvatar } from "./BotAvatarArt";
import { stateOfTaskPhase } from "./avatar/halfbeatCoat";
import {
  ACTION_LABELS,
  applyGazePointerMove,
  applyStageGazeMove,
  EXPRESSION_LABELS,
  resetGazePointer,
  triggerCharacterPoke,
} from "./botCharacterState";
import { type BotActionId, type BotExpressionId } from "./botUiAtoms";
import type { CompanionTaskPhaseId } from "./botTaskChoreographer";

export {
  ACTION_LABELS,
  applyGazePointerMove,
  applyStageGazeMove,
  EXPRESSION_LABELS,
  resetGazePointer,
  triggerCharacterPoke,
};

export interface BotCharacterRigProps {
  readonly preset: BotAvatarPresetId;
  readonly customDataUrl?: string;
  readonly expression: BotExpressionId;
  readonly action: BotActionId;
  readonly taskPhase?: CompanionTaskPhaseId;
  readonly size?: number;
  readonly width?: number;
  readonly height?: number;
  readonly stageVariant?: "companion" | "hero";
  readonly interactive?: boolean;
  readonly burstNonce?: number;
  readonly onPoke?: () => void;
  readonly className?: string;
}

export function BotCharacterRig({
  preset,
  customDataUrl,
  expression,
  action,
  taskPhase,
  size = 220,
  width,
  height,
  stageVariant = "companion",
  interactive = false,
  burstNonce = 0,
  onPoke,
  className = "",
}: BotCharacterRigProps): ReactElement {
  const stageWidth = width ?? size;
  const stageHeight = height ?? Math.round(stageWidth * 1.08);
  const avatarSize = Math.min(stageWidth, stageHeight);

  const stageBody = (
    <span
      className={`qj-char-stage qj-char-stage-${stageVariant}`}
      style={{ width: stageWidth, height: stageHeight }}
      data-action={action}
      data-burst-parity={burstNonce > 0 ? burstNonce % 2 : undefined}
    >
      <BotCompanionAvatar
        preset={preset}
        customDataUrl={customDataUrl}
        size={avatarSize}
        status={stateOfTaskPhase(taskPhase, expression)}
      />
    </span>
  );

  if (interactive) {
    return (
      <button
        type="button"
        className={`qj-char-rig interactive ${className}`.trim()}
        data-character-preset={preset}
        data-expression={expression}
        data-action={action}
        data-task-phase={taskPhase}
        aria-label={`千机：${EXPRESSION_LABELS[expression]} · ${ACTION_LABELS[action]}，点击互动`}
        title="点击与千机协作互动"
        onClick={() => onPoke?.()}
      >
        {stageBody}
      </button>
    );
  }

  return (
    <span
      className={`qj-char-rig ${className}`.trim()}
      data-character-preset={preset}
      data-expression={expression}
      data-action={action}
      data-task-phase={taskPhase}
    >
      {stageBody}
    </span>
  );
}
