/**
 * The Halfbeat avatar (半拍·彗星): its data, the morph between poses, the state the Bot's
 * avatar shows, and what the component renders.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HalfbeatAvatar } from "../src/builtin-plugins/bot-mode/avatar/HalfbeatAvatar";
import { botAvatarState } from "../src/builtin-plugins/bot-mode/avatar/botAvatarStatus";
import {
  DEFAULT_HALFBEAT_COAT,
  HALFBEAT_STATE_LABELS,
  resolveHalfbeatCoat,
  stateOfExpression,
} from "../src/builtin-plugins/bot-mode/avatar/halfbeatCoat";
import {
  HALFBEAT_COAT_IDS,
  HALFBEAT_COATS,
  HALFBEAT_POSES,
  HALFBEAT_LAYOUT,
  HALFBEAT_SKELETONS,
  HALFBEAT_VIEWBOX,
  type HalfbeatState,
} from "../src/builtin-plugins/bot-mode/avatar/halfbeatData";
import { celebrates } from "../src/builtin-plugins/bot-mode/avatar/halfbeatHooks";
import {
  buildPath,
  easeInOutCubic,
  geometryOf,
  lerpVector,
  smileOpacityOf,
} from "../src/builtin-plugins/bot-mode/avatar/halfbeatMorph";

const HALFBEAT_STATES = Object.keys(HALFBEAT_POSES) as HalfbeatState[];
const HALFBEAT_VECTOR_LENGTH = HALFBEAT_LAYOUT.smileOpacity[1];

describe("Halfbeat data", () => {
  it("has one vector of the same length for every state, all finite", () => {
    expect(HALFBEAT_STATES).toEqual(["idle", "thinking", "working", "waiting", "blocked", "done"]);
    for (const state of HALFBEAT_STATES) {
      const pose = HALFBEAT_POSES[state];
      expect(pose).toHaveLength(HALFBEAT_VECTOR_LENGTH);
      expect(pose.every((n) => Number.isFinite(n))).toBe(true);
    }
  });

  it("gives every state a pose of its own", () => {
    const keys = new Set(HALFBEAT_STATES.map((state) => HALFBEAT_POSES[state].join(",")));
    expect(keys.size).toBe(HALFBEAT_STATES.length);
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

  it("uses a square view box", () => {
    const [, , w, h] = HALFBEAT_VIEWBOX.split(" ").map(Number);
    expect(w).toBeGreaterThan(0);
    expect(w).toBe(h);
  });
});

describe("Halfbeat morph", () => {
  it("interpolates between two poses and hits both ends exactly", () => {
    const from = HALFBEAT_POSES.idle;
    const to = HALFBEAT_POSES.done;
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

  it("rebuilds each shape layer as a closed path of its skeleton", () => {
    for (const state of HALFBEAT_STATES) {
      const g = geometryOf(HALFBEAT_POSES[state]);
      expect(g.back.startsWith("M")).toBe(true);
      expect(g.back.endsWith("Z")).toBe(true);
      expect(g.front.endsWith("Z")).toBe(true);
      expect(g.body.endsWith("Z")).toBe(true);
      expect(`${g.back} ${g.front} ${g.body}`).not.toMatch(/NaN|undefined/);
      expect(g.back.replace(/[^A-Z]/g, "")).toBe(HALFBEAT_SKELETONS.back);
      expect(g.body.replace(/[^A-Z]/g, "")).toBe(HALFBEAT_SKELETONS.body);
    }
  });

  it("keeps the shape layers morph-compatible: halfway between two states still draws", () => {
    const g = geometryOf(lerpVector(HALFBEAT_POSES.idle, HALFBEAT_POSES.working, 0.5));
    expect(g.body.replace(/[^A-Z]/g, "")).toBe(HALFBEAT_SKELETONS.body);
    expect(g.eyeTransform).not.toMatch(/NaN/);
  });

  it("shows the smile only in the done pose and never lets the pupils go negative", () => {
    expect(geometryOf(HALFBEAT_POSES.done).smileOpacity).toBe(1);
    expect(geometryOf(HALFBEAT_POSES.idle).smileOpacity).toBe(0);
    for (const state of HALFBEAT_STATES) {
      for (const p of geometryOf(HALFBEAT_POSES[state]).pupils) {
        expect(p.rx).toBeGreaterThanOrEqual(0);
        expect(p.ry).toBeGreaterThanOrEqual(0);
      }
    }
    expect(geometryOf(HALFBEAT_POSES.done).pupils[0].rx).toBe(0);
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

describe("Halfbeat coats and states", () => {
  it("keeps the three retired presets as colours and falls back for anything unknown", () => {
    expect(resolveHalfbeatCoat("alabaster-felt")).toBe("flare");
    expect(resolveHalfbeatCoat("warm-felt")).toBe("sun");
    expect(resolveHalfbeatCoat("plush-ears")).toBe("ube");
    expect(resolveHalfbeatCoat("candy")).toBe("candy");
    expect(resolveHalfbeatCoat("custom")).toBe(DEFAULT_HALFBEAT_COAT);
    expect(resolveHalfbeatCoat("nonsense")).toBe(DEFAULT_HALFBEAT_COAT);
    expect(resolveHalfbeatCoat(undefined)).toBe(DEFAULT_HALFBEAT_COAT);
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
    expect(html).toContain('width="40"');
    expect(html).toContain(`viewBox="${HALFBEAT_VIEWBOX}"`);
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
    expect(done).toContain(geometryOf(HALFBEAT_POSES.done).body);
    expect(idle).toContain(geometryOf(HALFBEAT_POSES.idle).body);
    expect(done).not.toEqual(idle);
  });
});
