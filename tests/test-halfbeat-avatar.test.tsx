/**
 * The Halfbeat avatar (半拍): the twelve characters and their sprites, how a stored preset
 * reads, the state the Bot's avatar shows, and what the component renders.
 */
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { normalizeBotAvatarPreset } from "@qianji/protocol";
import { HalfbeatAvatar } from "../src/builtin-plugins/bot-mode/avatar/HalfbeatAvatar";
import { botAvatarState, freshPreset } from "../src/builtin-plugins/bot-mode/avatar/botAvatarStatus";
import {
  DEFAULT_HALFBEAT_CHARACTER,
  HALFBEAT_CHARACTER_IDS,
  presetOfCharacter,
  resolveHalfbeatCharacter,
  stateOfExpression,
} from "../src/builtin-plugins/bot-mode/avatar/halfbeatLook";
import {
  HALFBEAT_CHARACTER_LABELS,
  HALFBEAT_STATE_LABELS,
  HALFBEAT_STATES,
  halfbeatSprite,
} from "../src/builtin-plugins/bot-mode/avatar/halfbeatData";
import { celebrates } from "../src/builtin-plugins/bot-mode/avatar/halfbeatHooks";
import type { BotRosterEntry } from "@qianji/protocol";

const SPRITES = join(__dirname, "..", "src", "builtin-plugins", "bot-mode", "avatar", "sprites");

describe("Halfbeat sprites", () => {
  it("has twelve characters, each with a name", () => {
    expect(HALFBEAT_CHARACTER_IDS).toHaveLength(12);
    expect(new Set(HALFBEAT_CHARACTER_IDS).size).toBe(12);
    for (const id of HALFBEAT_CHARACTER_IDS) expect(HALFBEAT_CHARACTER_LABELS[id]).not.toBe("");
  });

  it("names every one of the twelve states in Chinese", () => {
    expect(HALFBEAT_STATES).toHaveLength(12);
    for (const state of HALFBEAT_STATES) expect(HALFBEAT_STATE_LABELS[state]).not.toBe("");
  });

  it("ships an animation and a still frame of every character in every state, and nothing else", () => {
    expect(readdirSync(SPRITES).sort()).toEqual([...HALFBEAT_CHARACTER_IDS].sort());
    for (const id of HALFBEAT_CHARACTER_IDS) {
      const expected = HALFBEAT_STATES.flatMap((state) => [`${state}.gif`, `${state}.png`]).sort();
      expect(readdirSync(join(SPRITES, id)).sort()).toEqual(expected);
      for (const file of expected) expect(statSync(join(SPRITES, id, file)).size).toBeGreaterThan(0);
    }
  });

  it("resolves a picture for every character in every state, moving or still", () => {
    const seen = new Set<string>();
    for (const id of HALFBEAT_CHARACTER_IDS) {
      for (const state of HALFBEAT_STATES) {
        const moving = halfbeatSprite(id, state, true);
        const still = halfbeatSprite(id, state, false);
        expect(moving).not.toBe("");
        expect(still).not.toBe("");
        expect(moving).not.toBe(still);
        seen.add(moving);
      }
    }
    expect(seen.size).toBe(HALFBEAT_CHARACTER_IDS.length * HALFBEAT_STATES.length);
  });
});

describe("Halfbeat characters and states", () => {
  it("reads a stored preset as a character", () => {
    for (const id of HALFBEAT_CHARACTER_IDS) {
      expect(resolveHalfbeatCharacter(presetOfCharacter(id))).toBe(id);
    }
    // a picture, and anything unknown, is drawn as the default character
    for (const odd of ["custom", "nonsense", "comet-flare", "-flare", ""]) {
      expect(resolveHalfbeatCharacter(odd)).toBe(DEFAULT_HALFBEAT_CHARACTER);
    }
    expect(resolveHalfbeatCharacter(undefined)).toBe(DEFAULT_HALFBEAT_CHARACTER);
  });

  it("turns an earlier coat into the character drawn in it, and keeps an earlier silhouette", () => {
    const coats = {
      flare: "bean",
      tang: "shroom",
      sun: "crack",
      citron: "fish",
      tide: "wave",
      bolt: "bell",
      ube: "bow",
      candy: "comet",
    } as const;
    for (const [coat, character] of Object.entries(coats)) expect(normalizeBotAvatarPreset(coat)).toBe(character);
    // eight coats, eight different characters: Bots told apart by colour stay apart
    expect(new Set(Object.values(coats)).size).toBe(8);
    expect(normalizeBotAvatarPreset("kite-tide")).toBe("kite");
    expect(normalizeBotAvatarPreset("bell-ube")).toBe("bell");
    expect(normalizeBotAvatarPreset("crack-flare")).toBe("crack");
    expect(normalizeBotAvatarPreset("alabaster-felt")).toBe("bean");
    expect(normalizeBotAvatarPreset("warm-felt")).toBe("crack");
    expect(normalizeBotAvatarPreset("plush-ears")).toBe("bow");
    expect(normalizeBotAvatarPreset("custom")).toBe("custom");
    expect(normalizeBotAvatarPreset("nonsense")).toBe("comet");
    for (const inherited of ["constructor", "toString", "kite-constructor"]) {
      expect(normalizeBotAvatarPreset(inherited)).toBe("comet");
    }
  });

  it("gives a new Bot a character no other Bot is", () => {
    const bot = (avatarPreset: string) => ({ avatarPreset }) as BotRosterEntry;
    expect(freshPreset([])).toBe("bean");
    expect(freshPreset([bot("bean"), bot("comet")])).toBe("crack");
    // an earlier coat counts as the character it now is
    expect(freshPreset([bot("flare")])).toBe("crack");
    const everyone = HALFBEAT_CHARACTER_IDS.map(bot);
    expect(HALFBEAT_CHARACTER_IDS).toContain(freshPreset(everyone));
  });

  it("maps the stage's expressions onto avatar states", () => {
    expect(stateOfExpression("focused")).toBe("working");
    expect(stateOfExpression("curious")).toBe("curious");
    expect(stateOfExpression("patrol")).toBe("thinking");
    expect(stateOfExpression("happy")).toBe("wink");
    expect(stateOfExpression("sleepy")).toBe("relief");
    expect(stateOfExpression("calm")).toBe("idle");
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
  it("shows the character's animation for its state at the size asked for", () => {
    const html = renderToStaticMarkup(createElement(HalfbeatAvatar, { character: "wave", state: "working", size: 40 }));
    expect(html).toContain(`src="${halfbeatSprite("wave", "working", true)}"`);
    expect(html).toContain('data-state="working"');
    expect(html).toContain('data-character="wave"');
    expect(html).toContain('data-live="true"');
    expect(html).toContain('width="40"');
    expect(html).toContain('height="40"');
  });

  it("never draws the 128 px art larger than it is", () => {
    const html = renderToStaticMarkup(createElement(HalfbeatAvatar, { size: 220 }));
    expect(html).toContain('width="128"');
    expect(html).toContain('height="128"');
  });

  it("shows a still frame of the same state when animation is off", () => {
    const html = renderToStaticMarkup(createElement(HalfbeatAvatar, { character: "kite", state: "done", animate: false }));
    expect(html).toContain(`src="${halfbeatSprite("kite", "done", false)}"`);
    expect(html).toContain('data-live="false"');
  });

  it("is the default character at rest when told nothing", () => {
    const html = renderToStaticMarkup(createElement(HalfbeatAvatar, {}));
    expect(html).toContain(`data-character="${DEFAULT_HALFBEAT_CHARACTER}"`);
    expect(html).toContain('data-state="idle"');
  });

  it("is hidden from assistive tech unless it has a name", () => {
    const decorative = renderToStaticMarkup(createElement(HalfbeatAvatar, { animate: false }));
    expect(decorative).toContain('aria-hidden="true"');
    expect(decorative).toContain('alt=""');
    const named = renderToStaticMarkup(createElement(HalfbeatAvatar, { label: "千机，执行中", animate: false }));
    expect(named).toContain('alt="千机，执行中"');
    expect(named).not.toContain("aria-hidden");
  });
});
