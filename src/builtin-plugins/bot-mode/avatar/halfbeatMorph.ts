/**
 * Pure helpers for the Halfbeat avatar: interpolate two pose vectors and turn a
 * vector into SVG attributes. No React, no DOM.
 */
import { HALFBEAT_LAYOUT, HALFBEAT_SKELETONS, type HalfbeatState, HALFBEAT_POSES } from "./halfbeatData.ts";

const ARITY: Readonly<Record<string, number>> = { M: 2, L: 2, C: 6, Q: 4, Z: 0 };

export interface HalfbeatEllipse {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
}

export interface HalfbeatGeometry {
  readonly back: string;
  readonly front: string;
  readonly body: string;
  readonly eyeTransform: string;
  readonly whites: readonly [string, string];
  readonly pupils: readonly [HalfbeatEllipse, HalfbeatEllipse];
  readonly smiles: readonly [string, string];
  readonly smileOpacity: number;
}

export function lerpVector(from: readonly number[], to: readonly number[], t: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < to.length; i += 1) {
    const a = from[i] ?? to[i] ?? 0;
    const b = to[i] ?? a;
    // exact at both ends, so a finished change lands on the pose as drawn
    out.push(t <= 0 ? a : t >= 1 ? b : a + (b - a) * t);
  }
  return out;
}

/** Ease in and out; the pose settles instead of stopping dead. */
export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Rebuild a path from its command letters and a flat list of numbers. */
export function buildPath(skeleton: string, values: readonly number[]): string {
  const parts: string[] = [];
  let cursor = 0;
  for (const command of skeleton) {
    const arity = ARITY[command];
    if (arity === undefined) throw new Error(`Unsupported path command ${command}`);
    const args = values.slice(cursor, cursor + arity).map(round);
    cursor += arity;
    parts.push(args.length === 0 ? command : `${command}${args.join(" ")}`);
  }
  return parts.join(" ");
}

function slice(vector: readonly number[], key: keyof typeof HALFBEAT_LAYOUT): readonly number[] {
  const [start, end] = HALFBEAT_LAYOUT[key];
  return vector.slice(start, end);
}

function ellipse(values: readonly number[], index: number): HalfbeatEllipse {
  const at = index * 4;
  return {
    cx: round(values[at] ?? 0),
    cy: round(values[at + 1] ?? 0),
    rx: Math.max(0, round(values[at + 2] ?? 0)),
    ry: Math.max(0, round(values[at + 3] ?? 0)),
  };
}

export function geometryOf(vector: readonly number[]): HalfbeatGeometry {
  const eye = slice(vector, "eye").map(round);
  const whites = slice(vector, "whites");
  const smiles = slice(vector, "smiles");
  const pupils = slice(vector, "pupils");
  const opacity = slice(vector, "smileOpacity")[0] ?? 0;
  return {
    back: buildPath(HALFBEAT_SKELETONS.back, slice(vector, "back")),
    front: buildPath(HALFBEAT_SKELETONS.front, slice(vector, "front")),
    body: buildPath(HALFBEAT_SKELETONS.body, slice(vector, "body")),
    eyeTransform: `translate(${eye[0] ?? 0} ${eye[1] ?? 0}) rotate(${eye[2] ?? 0}) scale(${eye[3] ?? 1})`,
    whites: [buildPath("MCCCZ", whites.slice(0, 20)), buildPath("MCCCZ", whites.slice(20, 40))],
    pupils: [ellipse(pupils, 0), ellipse(pupils, 1)],
    smiles: [buildPath("MC", smiles.slice(0, 8)), buildPath("MC", smiles.slice(8, 16))],
    smileOpacity: smileOpacityOf(opacity),
  };
}

/**
 * The smile arcs only show in the second half of a change, once the pupils have mostly
 * shrunk away; fading them in linearly would lay grey arcs over the pupils mid-way.
 */
export function smileOpacityOf(progress: number): number {
  const t = Math.min(1, Math.max(0, (progress - 0.5) / 0.5));
  return round(t * t * (3 - 2 * t));
}

export function poseOf(state: HalfbeatState): readonly number[] {
  return HALFBEAT_POSES[state];
}
