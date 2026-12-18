import { useId, type ReactElement } from "react";
import { BOT_AVATAR_CHARACTER_COATS } from "@qianji/protocol";
import {
  halfbeatCoatMatrix,
  halfbeatSprite,
  type HalfbeatCharacterId,
  type HalfbeatCoatId,
  type HalfbeatState,
} from "./halfbeatData.ts";
import { DEFAULT_HALFBEAT_CHARACTER } from "./halfbeatLook.ts";
import { usePrefersReducedMotion } from "./halfbeatHooks.ts";

/** The art is 192 px (1.5x the delivered set); a bigger slot centres it at that. */
export const HALFBEAT_SPRITE_PX = 192;

export interface HalfbeatAvatarProps {
  readonly character?: HalfbeatCharacterId;
  /** The colour pair; the character's own when left out. */
  readonly coat?: HalfbeatCoatId;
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
 * doing), drawn by the artist's animation and painted in a colour pair by an SVG colour
 * matrix. When the system asks for less motion, or the caller turns animation off, a still
 * frame of the same state stands in.
 */
export function HalfbeatAvatar({
  character = DEFAULT_HALFBEAT_CHARACTER,
  coat,
  state = "idle",
  size = 40,
  label,
  animate = true,
  className,
}: HalfbeatAvatarProps): ReactElement {
  const reduced = usePrefersReducedMotion();
  const filterId = `qj-halfbeat-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const live = animate && !reduced;
  const named = label !== undefined && label !== "";
  const drawn = Math.min(size, HALFBEAT_SPRITE_PX);
  const paint = coat ?? BOT_AVATAR_CHARACTER_COATS[character];

  return (
    <>
      <svg className="qj-halfbeat-paint" width="0" height="0" aria-hidden="true" focusable="false">
        <filter id={filterId} colorInterpolationFilters="sRGB">
          <feColorMatrix type="matrix" values={halfbeatCoatMatrix(paint)} />
        </filter>
      </svg>
      <img
        className={className === undefined ? "qj-halfbeat" : `qj-halfbeat ${className}`}
        src={halfbeatSprite(character, state, live)}
        width={drawn}
        height={drawn}
        style={{ filter: `url(#${filterId})` }}
        alt={named ? label : ""}
        aria-hidden={named ? undefined : true}
        draggable={false}
        decoding="async"
        data-state={state}
        data-character={character}
        data-coat={paint}
        data-live={live ? "true" : "false"}
      />
    </>
  );
}
