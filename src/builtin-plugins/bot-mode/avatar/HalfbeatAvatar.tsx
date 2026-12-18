import type { ReactElement } from "react";
import { halfbeatSprite, type HalfbeatCharacterId, type HalfbeatState } from "./halfbeatData.ts";
import { DEFAULT_HALFBEAT_CHARACTER } from "./halfbeatLook.ts";
import { usePrefersReducedMotion } from "./halfbeatHooks.ts";

/** The art is 128 px; drawn any larger its hard edges show, so a bigger slot centres it at that. */
export const HALFBEAT_SPRITE_PX = 128;

export interface HalfbeatAvatarProps {
  readonly character?: HalfbeatCharacterId;
  readonly state?: HalfbeatState;
  readonly size?: number;
  /** Accessible name. Without it the avatar is decorative and hidden from assistive tech. */
  readonly label?: string;
  /** Set to false to show a still frame of the state (pickers, tests). */
  readonly animate?: boolean;
  readonly className?: string;
}

/**
 * 半拍 · Halfbeat, the Bot's avatar: a character (identity) in a state (what the Bot is
 * doing), drawn by the artist's animation. When the system asks for less motion, or the
 * caller turns animation off, a still frame of the same state stands in.
 */
export function HalfbeatAvatar({
  character = DEFAULT_HALFBEAT_CHARACTER,
  state = "idle",
  size = 40,
  label,
  animate = true,
  className,
}: HalfbeatAvatarProps): ReactElement {
  const reduced = usePrefersReducedMotion();
  const live = animate && !reduced;
  const named = label !== undefined && label !== "";
  const drawn = Math.min(size, HALFBEAT_SPRITE_PX);

  return (
    <img
      className={className === undefined ? "qj-halfbeat" : `qj-halfbeat ${className}`}
      src={halfbeatSprite(character, state, live)}
      width={drawn}
      height={drawn}
      alt={named ? label : ""}
      aria-hidden={named ? undefined : true}
      draggable={false}
      decoding="async"
      data-state={state}
      data-character={character}
      data-live={live ? "true" : "false"}
    />
  );
}
