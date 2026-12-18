/**
 * The Halfbeat avatar (半拍): its data, the morph between poses, the silhouettes that have only
 * idle art, the state the Bot's avatar shows, and what the component renders.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HalfbeatAvatar } from "../src/builtin-plugins/bot-mode/avatar/HalfbeatAvatar";
import { botAvatarState } from "../src/builtin-plugins/bot-mode/avatar/botAvatarStatus";
import {
  DEFAULT_HALFBEAT_COAT,
  HALFBEAT_STATE_LABELS,
  presetOfLook,
  resolveHalfbeatLook,
  stateOfExpression,
} from "../src/builtin-plugins/bot-mode/avatar/halfbeatCoat";
import {
  HALFBEAT_COAT_IDS,
  HALFBEAT_COATS,
  HALFBEAT_SHAPE_IDS,
  HALFBEAT_SHAPES,
  type HalfbeatState,
} from "../src/builtin-plugins/bot-mode/avatar/halfbeatData";
import { celebrates } from "../src/builtin-plugins/bot-mode/avatar/halfbeatHooks";
import {
  buildPath,
  easeInOutCubic,
  geometryOf,
  layoutOf,
  lerpVector,
  poseOf,
  smileOpacityOf,
} from "../src/builtin-plugins/bot-mode/avatar/halfbeatMorph";

const COMET = HALFBEAT_SHAPES.comet.poses;
const HALFBEAT_STATES = Object.keys(COMET) as HalfbeatState[];
const OTHER_SHAPES = HALFBEAT_SHAPE_IDS.filter((id) => id !== "comet");

describe("Halfbeat data", () => {
  it("draws the comet in every state, each pose the same length and finite", () => {
    expect(HALFBEAT_STATES).toEqual(["idle", "thinking", "working", "waiting", "blocked", "done"]);
    const length = layoutOf("comet").smileOpacity[1];
    for (const state of HALFBEAT_STATES) {
      const pose = COMET[state] ?? [];
      expect(pose).toHaveLength(length);
      expect(pose.every((n) => Number.isFinite(n))).toBe(true);
    }
  });

  it("gives every comet state a pose of its own", () => {
    const keys = new Set(HALFBEAT_STATES.map((state) => (COMET[state] ?? []).join(",")));
    expect(keys.size).toBe(HALFBEAT_STATES.length);
  });

  it("has four silhouettes, three of them with idle art only", () => {
    expect(HALFBEAT_SHAPE_IDS).toEqual(["comet", "kite", "bell", "crack"]);
    for (const id of OTHER_SHAPES) {
      const poses = HALFBEAT_SHAPES[id].poses;
      expect(Object.keys(poses)).toEqual(["idle"]);
      expect(poses.idle).toHaveLength(layoutOf(id).smileOpacity[1]);
      expect(poses.idle.every((n) => Number.isFinite(n))).toBe(true);
    }
  });

  it("offers eight coats with a back, a front and a dark body colour", () => {
    expect(HALFBEAT_COAT_IDS).toHaveLength(8);
    for (const id of HALFBEAT_COAT_IDS) {
      const coat = HALFBEAT_COATS[id];
      expect(coat.back).toMatch(/^#[0-9A-F]{6}$/i);
      expect(coat.front).toMatch(/^#[0-9A-F]{6}$/i);
      expect(coat.body).toMatch(/^#[0-9A-F]{6}$/i);
      expect(coat.label).not.toBe("");
    }
    expect(new Set(HALFBEAT_COAT_IDS.map((id) => HALFBEAT_COATS[id].front)).size).toBe(8);
  });

  it("uses a square view box for every silhouette", () => {
    for (const id of HALFBEAT_SHAPE_IDS) {
      const [, , w, h] = HALFBEAT_SHAPES[id].viewBox.split(" ").map(Number);
      expect(w).toBeGreaterThan(0);
      expect(w).toBe(h);
    }
  });

  it("lays a pose out by the skeletons of its silhouette", () => {
    for (const id of HALFBEAT_SHAPE_IDS) {
      const layout = layoutOf(id);
      expect(layout.back[0]).toBe(0);
      expect(layout.front[0]).toBe(layout.back[1]);
      expect(layout.body[0]).toBe(layout.front[1]);
      expect(layout.eye[0]).toBe(layout.body[1]);
      // eye transform 4, whites 40, pupils 8, smiles 16, smile opacity 1
      expect(layout.smileOpacity[1] - layout.eye[0]).toBe(69);
    }
  });
});

describe("Halfbeat morph", () => {
  it("interpolates between two poses and hits both ends exactly", () => {
    const from = poseOf("comet", "idle");
    const to = poseOf("comet", "done");
    expect(lerpVector(from, to, 0)).toEqual([...from]);
    expect(lerpVector(from, to, 1)).toEqual([...to]);
    const mid = lerpVector(from, to, 0.5);
    expect(mid).toHaveLength(from.length);
    expect(mid.every((n) => Number.isFinite(n))).toBe(true);
  });

  it("eases from 0 to 1 and never leaves that range", () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    for (let i = 0; i <= 20; i += 1) {
      const v = easeInOutCubic(i / 20);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("rebuilds each shape layer of every silhouette in every state as a closed path of its skeleton", () => {
    for (const id of HALFBEAT_SHAPE_IDS) {
      const { skeletons } = HALFBEAT_SHAPES[id];
      for (const state of HALFBEAT_STATES) {
        const g = geometryOf(id, poseOf(id, state));
        for (const layer of [g.back, g.front, g.body]) {
          expect(layer.startsWith("M")).toBe(true);
          expect(layer.endsWith("Z")).toBe(true);
          expect(layer).not.toMatch(/NaN|undefined/);
        }
        expect(g.back.replace(/[^A-Z]/g, "")).toBe(skeletons.back);
        expect(g.front.replace(/[^A-Z]/g, "")).toBe(skeletons.front);
        expect(g.body.replace(/[^A-Z]/g, "")).toBe(skeletons.body);
        expect(g.eyeTransform).not.toMatch(/NaN/);
      }
    }
  });

  it("keeps the shape layers morph-compatible: halfway between two states still draws", () => {
    const g = geometryOf("comet", lerpVector(poseOf("comet", "idle"), poseOf("comet", "working"), 0.5));
    expect(g.body.replace(/[^A-Z]/g, "")).toBe(HALFBEAT_SHAPES.comet.skeletons.body);
    expect(g.eyeTransform).not.toMatch(/NaN/);
  });

  it("shows the smile only in the done pose and never lets the pupils go negative", () => {
    for (const id of HALFBEAT_SHAPE_IDS) {
      expect(geometryOf(id, poseOf(id, "done")).smileOpacity).toBe(1);
      expect(geometryOf(id, poseOf(id, "idle")).smileOpacity).toBe(0);
      for (const state of HALFBEAT_STATES) {
        for (const p of geometryOf(id, poseOf(id, state)).pupils) {
          expect(p.rx).toBeGreaterThanOrEqual(0);
          expect(p.ry).toBeGreaterThanOrEqual(0);
        }
      }
      expect(geometryOf(id, poseOf(id, "done")).pupils[0].rx).toBe(0);
    }
  });

  it("holds the smile back until the second half of a change", () => {
    expect(smileOpacityOf(0)).toBe(0);
    expect(smileOpacityOf(0.5)).toBe(0);
    expect(smileOpacityOf(0.75)).toBeGreaterThan(0);
    expect(smileOpacityOf(0.75)).toBeLessThan(1);
    expect(smileOpacityOf(1)).toBe(1);
  });

  it("builds paths from a skeleton and rejects unknown commands", () => {
    expect(buildPath("MCZ", [1, 2, 3, 4, 5, 6, 7, 8])).toBe("M1 2 C3 4 5 6 7 8 Z");
    expect(() => buildPath("MX", [1, 2])).toThrow(/Unsupported/);
  });
});

describe("Halfbeat silhouettes without art for a state", () => {
  it("keeps their own shape and idle eyes, and draws idle as drawn", () => {
    for (const id of OTHER_SHAPES) {
      const idle = HALFBEAT_SHAPES[id].poses.idle;
      expect(poseOf(id, "idle")).toBe(idle);
      const own = layoutOf(id).eye[0];
      for (const state of HALFBEAT_STATES) {
        const pose = poseOf(id, state);
        expect(pose).toHaveLength(idle.length);
        expect(pose.every((n) => Number.isFinite(n))).toBe(true);
        // the silhouette itself never changes: only the eyes do
        expect(pose.slice(0, own)).toEqual(idle.slice(0, own));
      }
    }
  });

  it("changes their eyes the way the comet's eyes change, but keeps them on the face", () => {
    const cometEye = layoutOf("comet").eye[0];
    const cometIdle = poseOf("comet", "idle");
    for (const id of OTHER_SHAPES) {
      const eye = layoutOf(id).eye[0];
      const idle = poseOf(id, "idle");
      for (const state of HALFBEAT_STATES.filter((s) => s !== "idle")) {
        const pose = poseOf(id, state);
        const cometPose = poseOf("comet", state);
        // the eyes do not travel across the face the way they do on the comet's moving body
        expect(pose[eye]).toBeCloseTo(idle[eye] ?? 0, 6);
        expect(pose[eye + 1]).toBeCloseTo(idle[eye + 1] ?? 0, 6);
        // they tilt by half of the comet's tilt
        const tilt = (cometPose[cometEye + 2] ?? 0) - (cometIdle[cometEye + 2] ?? 0);
        expect((pose[eye + 2] ?? 0) - (idle[eye + 2] ?? 0)).toBeCloseTo(tilt / 2, 6);
        // the pupils look the way the comet's look: the same direction, by at most its distance
        // (less where the white is too small to hold them any further out)
        const pupilAt = 4 + 40;
        const moved = (pose[eye + pupilAt] ?? 0) - (idle[eye + pupilAt] ?? 0);
        const theirs = (cometPose[cometEye + pupilAt] ?? 0) - (cometIdle[cometEye + pupilAt] ?? 0);
        expect(moved * Math.sign(theirs)).toBeGreaterThanOrEqual(-1e-6);
        expect(Math.abs(moved)).toBeLessThanOrEqual(Math.abs(theirs) + 1e-6);
        // the eyes differ from idle, so the state shows
        expect(pose.slice(eye).join(",")).not.toBe(idle.slice(eye).join(","));
      }
    }
  });

  it("gives them each state's own eyes, so states can be told apart", () => {
    for (const id of OTHER_SHAPES) {
      const eyes = new Set(HALFBEAT_STATES.map((state) => poseOf(id, state).slice(layoutOf(id).eye[0]).join(",")));
      expect(eyes.size).toBe(HALFBEAT_STATES.length);
    }
  });

  it("keeps their pupils inside the whites of their eyes", () => {
    for (const id of OTHER_SHAPES) {
      const eye = layoutOf(id).eye[0];
      for (const state of HALFBEAT_STATES) {
        const pose = poseOf(id, state);
        if (state === "done") continue; // the pupils are gone, a smile is drawn instead
        for (let side = 0; side < 2; side += 1) {
          const whites = pose.slice(eye + 4 + side * 20, eye + 24 + side * 20);
          const xs = whites.filter((_, i) => i % 2 === 0);
          const ys = whites.filter((_, i) => i % 2 === 1);
          const at = eye + 44 + side * 4;
          const cx = pose[at] ?? 0;
          const cy = pose[at + 1] ?? 0;
          expect(cx).toBeGreaterThanOrEqual(Math.min(...xs));
          expect(cx).toBeLessThanOrEqual(Math.max(...xs));
          expect(cy).toBeGreaterThanOrEqual(Math.min(...ys));
          expect(cy).toBeLessThanOrEqual(Math.max(...ys));
        }
      }
    }
  });

  it("remembers a derived pose instead of building it again", () => {
    expect(poseOf("kite", "working")).toBe(poseOf("kite", "working"));
  });
});

describe("Halfbeat coats and states", () => {
  it("reads a stored preset as a silhouette and a coat", () => {
    expect(resolveHalfbeatLook("flare")).toEqual({ shape: "comet", coat: "flare" });
    expect(resolveHalfbeatLook("candy")).toEqual({ shape: "comet", coat: "candy" });
    expect(resolveHalfbeatLook("kite-tide")).toEqual({ shape: "kite", coat: "tide" });
    expect(resolveHalfbeatLook("bell-ube")).toEqual({ shape: "bell", coat: "ube" });
    expect(resolveHalfbeatLook("crack-sun")).toEqual({ shape: "crack", coat: "sun" });
    // the three retired characters are their nearest coat
    expect(resolveHalfbeatLook("alabaster-felt")).toEqual({ shape: "comet", coat: "flare" });
    expect(resolveHalfbeatLook("warm-felt")).toEqual({ shape: "comet", coat: "sun" });
    expect(resolveHalfbeatLook("plush-ears")).toEqual({ shape: "comet", coat: "ube" });
    // anything else is the default comet; a picture is drawn elsewhere
    for (const odd of ["custom", "nonsense", "kite-", "kite-nonsense", "comet-flare", "-flare", ""]) {
      expect(resolveHalfbeatLook(odd)).toEqual({ shape: "comet", coat: DEFAULT_HALFBEAT_COAT });
    }
    expect(resolveHalfbeatLook(undefined)).toEqual({ shape: "comet", coat: DEFAULT_HALFBEAT_COAT });
  });

  it("stores the comet as a bare coat and the others as silhouette and coat", () => {
    expect(presetOfLook({ shape: "comet", coat: "tide" })).toBe("tide");
    expect(presetOfLook({ shape: "kite", coat: "tide" })).toBe("kite-tide");
    for (const shape of HALFBEAT_SHAPE_IDS) {
      for (const coat of HALFBEAT_COAT_IDS) {
        expect(resolveHalfbeatLook(presetOfLook({ shape, coat }))).toEqual({ shape, coat });
      }
    }
  });

  it("names every state in Chinese", () => {
    for (const state of HALFBEAT_STATES) expect(HALFBEAT_STATE_LABELS[state]).not.toBe("");
  });

  it("maps the stage's expressions onto avatar states", () => {
    expect(stateOfExpression("focused")).toBe("working");
    expect(stateOfExpression("curious")).toBe("thinking");
    expect(stateOfExpression("patrol")).toBe("thinking");
    expect(stateOfExpression("happy")).toBe("done");
    expect(stateOfExpression("calm")).toBe("idle");
    expect(stateOfExpression("sleepy")).toBe("idle");
    expect(stateOfExpression(undefined)).toBe("idle");
  });

  it("shows what is most urgent: waiting, then working, then a failed main chat, then rest", () => {
    const base = { mainSessionId: "main", pendingApprovals: [] as unknown[] };
    expect(botAvatarState({ ...base, sideThreads: [] })).toBe("idle");
    expect(botAvatarState({ ...base, sideThreads: [{ sessionId: "a", status: "idle" }] })).toBe("idle");
    expect(botAvatarState({ ...base, sideThreads: [{ sessionId: "a", status: "running" }] })).toBe("working");
    expect(botAvatarState({ ...base, sideThreads: [{ sessionId: "main", status: "error" }] })).toBe("blocked");
    // an error in some old side chat does not make the Bot look stuck
    expect(botAvatarState({ ...base, sideThreads: [{ sessionId: "old", status: "error" }] })).toBe("idle");
    expect(
      botAvatarState({
        ...base,
        sideThreads: [{ sessionId: "a", status: "running" }, { sessionId: "b", status: "awaiting-approval" }],
      }),
    ).toBe("waiting");
    expect(botAvatarState({ ...base, pendingApprovals: [{}], sideThreads: [{ sessionId: "a", status: "running" }] })).toBe("waiting");
    expect(botAvatarState({ ...base, sideThreads: [{ sessionId: "main", status: "error" }, { sessionId: "a", status: "running" }] })).toBe("working");
  });

  it("celebrates only when working ends straight in idle", () => {
    expect(celebrates("working", "idle")).toBe(true);
    expect(celebrates("working", "waiting")).toBe(false);
    expect(celebrates("working", "blocked")).toBe(false);
    expect(celebrates("idle", "idle")).toBe(false);
    expect(celebrates("waiting", "idle")).toBe(false);
  });
});

describe("HalfbeatAvatar", () => {
  it("renders the three shape layers in the coat's colours", () => {
    const html = renderToStaticMarkup(createElement(HalfbeatAvatar, { coat: "tide", state: "working", size: 40, animate: false }));
    const coat = HALFBEAT_COATS.tide;
    expect(html).toContain(`fill="${coat.back}"`);
    expect(html).toContain(`fill="${coat.front}"`);
    expect(html).toContain(`fill="${coat.body}"`);
    expect(html).toContain('data-state="working"');
    expect(html).toContain('data-coat="tide"');
    expect(html).toContain('data-shape="comet"');
    expect(html).toContain('width="40"');
    expect(html).toContain(`viewBox="${HALFBEAT_SHAPES.comet.viewBox}"`);
  });

  it("draws any silhouette in any state with that silhouette's own view box", () => {
    for (const shape of OTHER_SHAPES) {
      for (const state of HALFBEAT_STATES) {
        const html = renderToStaticMarkup(createElement(HalfbeatAvatar, { shape, coat: "citron", state, animate: false }));
        expect(html).toContain(`data-shape="${shape}"`);
        expect(html).toContain(`viewBox="${HALFBEAT_SHAPES[shape].viewBox}"`);
        expect(html).toContain(geometryOf(shape, poseOf(shape, state)).body);
        expect(html).not.toMatch(/NaN|undefined/);
      }
    }
  });

  it("is hidden from assistive tech unless it has a name", () => {
    const decorative = renderToStaticMarkup(createElement(HalfbeatAvatar, { animate: false }));
    expect(decorative).toContain('aria-hidden="true"');
    expect(decorative).not.toContain('role="img"');
    const named = renderToStaticMarkup(createElement(HalfbeatAvatar, { label: "千机，执行中", animate: false }));
    expect(named).toContain('role="img"');
    expect(named).toContain('aria-label="千机，执行中"');
    expect(named).not.toContain("aria-hidden");
  });

  it("draws the pose of its state without gliding when animation is off", () => {
    const done = renderToStaticMarkup(createElement(HalfbeatAvatar, { state: "done", animate: false }));
    const idle = renderToStaticMarkup(createElement(HalfbeatAvatar, { state: "idle", animate: false }));
    expect(done).toContain('data-live="false"');
    expect(done).toContain(geometryOf("comet", poseOf("comet", "done")).body);
    expect(idle).toContain(geometryOf("comet", poseOf("comet", "idle")).body);
    expect(done).not.toEqual(idle);
  });
});
