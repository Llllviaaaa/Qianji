import type { ReactElement } from "react";
import { HALFBEAT_COATS, HALFBEAT_SMILE_WIDTH, HALFBEAT_VIEWBOX, type HalfbeatCoatId, type HalfbeatState } from "./halfbeatData.ts";
import { DEFAULT_HALFBEAT_COAT } from "./halfbeatCoat.ts";
import { usePrefersReducedMotion, useHalfbeatVector } from "./halfbeatHooks.ts";
import { geometryOf } from "./halfbeatMorph.ts";

export interface HalfbeatAvatarProps {
  readonly coat?: HalfbeatCoatId;
  readonly state?: HalfbeatState;
  readonly size?: number;
  /** Accessible name. Without it the avatar is decorative and hidden from assistive tech. */
  readonly label?: string;
  /** Set to false to draw the pose without gliding or idle motion (previews, tests). */
  readonly animate?: boolean;
  readonly className?: string;
}

/**
 * 半拍 · Halfbeat, the Bot's avatar: a comet that is both identity (coat) and live status
 * (pose). The pose glides between states; idle motion is plain CSS and switched off when
 * the system asks for less motion.
 */
export function HalfbeatAvatar({
  coat = DEFAULT_HALFBEAT_COAT,
  state = "idle",
  size = 40,
  label,
  animate = true,
  className,
}: HalfbeatAvatarProps): ReactElement {
  const reduced = usePrefersReducedMotion();
  const live = animate && !reduced;
  const geometry = geometryOf(useHalfbeatVector(state, live));
  const palette = HALFBEAT_COATS[coat];
  const named = label !== undefined && label !== "";

  return (
    <svg
      className={className === undefined ? "qj-halfbeat" : `qj-halfbeat ${className}`}
      width={size}
      height={size}
      viewBox={HALFBEAT_VIEWBOX}
      role={named ? "img" : undefined}
      aria-label={named ? label : undefined}
      aria-hidden={named ? undefined : true}
      focusable="false"
      data-state={state}
      data-coat={coat}
      data-live={live ? "true" : "false"}
    >
      <g className="qj-halfbeat-shell">
        <path d={geometry.back} fill={palette.back} />
        <path d={geometry.front} fill={palette.front} />
        <path d={geometry.body} fill={palette.body} />
      </g>
      <g className="qj-halfbeat-blink">
        <g transform={geometry.eyeTransform}>
          {geometry.whites.map((d, index) => (
            <path key={`white-${index}`} d={d} fill="#FFFEF2" />
          ))}
          {geometry.pupils.map((p, index) => (
            <ellipse key={`pupil-${index}`} cx={p.cx} cy={p.cy} rx={p.rx} ry={p.ry} fill={palette.body} />
          ))}
          {geometry.smiles.map((d, index) => (
            <path
              key={`smile-${index}`}
              d={d}
              fill="none"
              stroke={palette.body}
              strokeWidth={HALFBEAT_SMILE_WIDTH}
              strokeLinecap="round"
              opacity={geometry.smileOpacity}
            />
          ))}
        </g>
      </g>
    </svg>
  );
}
