import type { ReactElement } from "react";
import {
  HALFBEAT_COATS,
  HALFBEAT_SHAPES,
  HALFBEAT_SMILE_WIDTH,
  type HalfbeatCoatId,
  type HalfbeatShapeId,
  type HalfbeatState,
} from "./halfbeatData.ts";
import { DEFAULT_HALFBEAT_COAT } from "./halfbeatCoat.ts";
import { usePrefersReducedMotion, useHalfbeatVector } from "./halfbeatHooks.ts";
import { geometryOf } from "./halfbeatMorph.ts";

export interface HalfbeatAvatarProps {
  readonly shape?: HalfbeatShapeId;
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
 * 半拍 · Halfbeat, the Bot's avatar: a silhouette (the comet by default) that is both identity
 * (shape and coat) and live status (pose). The pose glides between states; idle motion is plain
 * CSS and switched off when the system asks for less motion.
 */
export function HalfbeatAvatar(props: HalfbeatAvatarProps): ReactElement {
  // One silhouette per figure: the pose vectors of two silhouettes have different lengths.
  return <HalfbeatFigure key={props.shape ?? "comet"} {...props} />;
}

function HalfbeatFigure({
  shape = "comet",
  coat = DEFAULT_HALFBEAT_COAT,
  state = "idle",
  size = 40,
  label,
  animate = true,
  className,
}: HalfbeatAvatarProps): ReactElement {
  const reduced = usePrefersReducedMotion();
  const live = animate && !reduced;
  const geometry = geometryOf(shape, useHalfbeatVector(shape, state, live));
  const palette = HALFBEAT_COATS[coat];
  const named = label !== undefined && label !== "";

  return (
    <svg
      className={className === undefined ? "qj-halfbeat" : `qj-halfbeat ${className}`}
      width={size}
      height={size}
      viewBox={HALFBEAT_SHAPES[shape].viewBox}
      role={named ? "img" : undefined}
      aria-label={named ? label : undefined}
      aria-hidden={named ? undefined : true}
      focusable="false"
      data-state={state}
      data-shape={shape}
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
