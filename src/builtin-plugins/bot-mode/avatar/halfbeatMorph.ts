/**
 * Pure helpers for the Halfbeat avatar: interpolate two pose vectors and turn a
 * vector into SVG attributes. No React, no DOM.
 */
import { HALFBEAT_SHAPES, type HalfbeatShapeId, type HalfbeatState } from "./halfbeatData.ts";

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

/** Numbers that follow the shape layers: eye transform 4, whites 40, pupils 8, smiles 16, smile opacity 1. */
const EYE_PART = 69;

export interface HalfbeatLayout {
  readonly back: readonly [number, number];
  readonly front: readonly [number, number];
  readonly body: readonly [number, number];
  readonly eye: readonly [number, number];
  readonly whites: readonly [number, number];
  readonly pupils: readonly [number, number];
  readonly smiles: readonly [number, number];
  readonly smileOpacity: readonly [number, number];
}

function numbersIn(skeleton: string): number {
  let total = 0;
  for (const command of skeleton) total += ARITY[command] ?? 0;
  return total;
}

const layouts = new Map<HalfbeatShapeId, HalfbeatLayout>();

/** Which slice of a pose vector holds what; the shape layers differ in length from silhouette to silhouette. */
export function layoutOf(shape: HalfbeatShapeId): HalfbeatLayout {
  const known = layouts.get(shape);
  if (known !== undefined) return known;
  const { skeletons } = HALFBEAT_SHAPES[shape];
  let at = 0;
  const next = (length: number): readonly [number, number] => {
    const range: readonly [number, number] = [at, at + length];
    at += length;
    return range;
  };
  const layout: HalfbeatLayout = {
    back: next(numbersIn(skeletons.back)),
    front: next(numbersIn(skeletons.front)),
    body: next(numbersIn(skeletons.body)),
    eye: next(4),
    whites: next(40),
    pupils: next(8),
    smiles: next(16),
    smileOpacity: next(1),
  };
  layouts.set(shape, layout);
  return layout;
}

function slice(vector: readonly number[], range: readonly [number, number]): readonly number[] {
  return vector.slice(range[0], range[1]);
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

export function geometryOf(shape: HalfbeatShapeId, vector: readonly number[]): HalfbeatGeometry {
  const layout = layoutOf(shape);
  const { skeletons } = HALFBEAT_SHAPES[shape];
  const eye = slice(vector, layout.eye).map(round);
  const whites = slice(vector, layout.whites);
  const smiles = slice(vector, layout.smiles);
  const pupils = slice(vector, layout.pupils);
  const opacity = slice(vector, layout.smileOpacity)[0] ?? 0;
  return {
    back: buildPath(skeletons.back, slice(vector, layout.back)),
    front: buildPath(skeletons.front, slice(vector, layout.front)),
    body: buildPath(skeletons.body, slice(vector, layout.body)),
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

function at(values: readonly number[], index: number): number {
  return values[index] ?? 0;
}

/** How much `now` is of `was`, for sizes; a size that was nothing stays as it is. */
function ratio(now: number, was: number): number {
  return Math.abs(was) < 0.001 ? 1 : now / was;
}

/**
 * The comet's eyes ride on a body that changes shape with the state, so their position moves
 * with it. A silhouette that keeps its shape keeps its eyes in place and tilts them only half
 * as far; what is left of the comet's change is the look in the eyes themselves.
 */
const EYE_TRAVEL = 0;
const EYE_TILT = 0.5;
/** How much of a pupil's own radius must stay inside its white when its centre is kept there. */
const PUPIL_INSET = 0.55;

/**
 * The pose of a silhouette that has only idle art, in a state it was not drawn in: its own
 * shape layers and eye placement, with the eyes changed the way the comet's eyes change from
 * idle to that state: the whites and pupils move by the same distance, sizes follow by the
 * same proportion, and the smile arcs are the comet's, which live in the eyes' own coordinates.
 */
function deriveFromComet(shape: HalfbeatShapeId, state: HalfbeatState): readonly number[] {
  const idle = HALFBEAT_SHAPES[shape].poses.idle;
  const comet = HALFBEAT_SHAPES.comet.poses;
  const cometState = comet[state];
  if (cometState === undefined) return idle;
  const own = idle.length - EYE_PART;
  const cometOwn = comet.idle.length - EYE_PART;
  const mine = (i: number) => at(idle, own + i);
  const was = (i: number) => at(comet.idle, cometOwn + i);
  const now = (i: number) => at(cometState, cometOwn + i);
  const out = idle.slice(0, own);
  // eye transform: stays put (see EYE_TRAVEL), tilts by part of the comet's tilt, scales by the same proportion
  out.push(mine(0) + (now(0) - was(0)) * EYE_TRAVEL, mine(1) + (now(1) - was(1)) * EYE_TRAVEL);
  out.push(mine(2) + (now(2) - was(2)) * EYE_TILT);
  out.push(mine(3) * ratio(now(3), was(3)));
  // eye whites
  for (let i = 4; i < 44; i += 1) out.push(mine(i) + now(i) - was(i));
  // pupils: centres move, radii scale
  for (let pupil = 0; pupil < 2; pupil += 1) {
    const base = 44 + pupil * 4;
    out.push(mine(base) + now(base) - was(base), mine(base + 1) + now(base + 1) - was(base + 1));
    out.push(mine(base + 2) * ratio(now(base + 2), was(base + 2)), mine(base + 3) * ratio(now(base + 3), was(base + 3)));
  }
  // smile arcs and their opacity
  for (let i = 52; i < EYE_PART; i += 1) out.push(now(i));
  keepPupilsInWhites(out, own);
  return out;
}

/**
 * A pupil that started at the edge of its white, moved the comet's distance, can leave it. Pull
 * each pupil back until its centre is inside the white, less a little of its own size.
 */
function keepPupilsInWhites(pose: number[], own: number): void {
  for (let eye = 0; eye < 2; eye += 1) {
    const whites = pose.slice(own + 4 + eye * 20, own + 24 + eye * 20);
    const xs = whites.filter((_, i) => i % 2 === 0);
    const ys = whites.filter((_, i) => i % 2 === 1);
    const base = own + 44 + eye * 4;
    const ranges = [
      { at: base, values: xs, size: at(pose, base + 2) },
      { at: base + 1, values: ys, size: at(pose, base + 3) },
    ];
    for (const { at: index, values, size } of ranges) {
      const low = Math.min(...values);
      const high = Math.max(...values);
      const centre = (low + high) / 2;
      const room = Math.max(0, (high - low) / 2 - size * PUPIL_INSET);
      pose[index] = Math.min(centre + room, Math.max(centre - room, at(pose, index)));
    }
  }
}

const derived = new Map<string, readonly number[]>();

/** The pose vector of a silhouette in a state: as drawn, or derived from the comet's eyes. */
export function poseOf(shape: HalfbeatShapeId, state: HalfbeatState): readonly number[] {
  const drawn = HALFBEAT_SHAPES[shape].poses[state];
  if (drawn !== undefined) return drawn;
  const key = `${shape}:${state}`;
  const known = derived.get(key);
  if (known !== undefined) return known;
  const pose = deriveFromComet(shape, state);
  derived.set(key, pose);
  return pose;
}
