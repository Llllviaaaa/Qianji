import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "vitest";
import { DARK_PALETTE, LIGHT_PALETTE, type ThemePalette } from "../src/lib/appearanceCatalog";

/**
 * Secondary and muted text must stay readable on the surfaces it sits on (WCAG AA, 4.5:1).
 * `--qj-text-muted` was #7d7e82 (3.9:1 on the sidebar) in light and #77787d in dark, and the time
 * labels, sublines and counts that use it were hard to read. This keeps the two palettes, and the
 * copy of the values in tokens.css, from drifting back.
 */
const TOKENS_CSS = readFileSync(resolve(__dirname, "..", "src/styles/tokens.css"), "utf8");
const AA = 4.5;

type Rgb = readonly [number, number, number];

function parse(color: string): { rgb: Rgb; alpha: number } {
  const hex = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (hex?.[1] !== undefined) {
    const n = parseInt(hex[1], 16);
    return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], alpha: 1 };
  }
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(color.trim());
  assert.ok(rgba, `cannot read colour ${color}`);
  return { rgb: [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])], alpha: rgba[4] === undefined ? 1 : Number(rgba[4]) };
}

function over(base: Rgb, color: string): Rgb {
  const { rgb, alpha } = parse(color);
  return [0, 1, 2].map((i) => Math.round((base[i] ?? 0) * (1 - alpha) + (rgb[i] ?? 0) * alpha)) as unknown as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

/** The surfaces text rests on, and a hovered sidebar row (the fill is translucent, so it is composed). */
function surfaces(p: ThemePalette): Array<[string, Rgb]> {
  const sidebar = parse(p.sidebar).rgb;
  return [
    ["app", parse(p.app).rgb],
    ["sidebar", sidebar],
    ["panel", parse(p.panel).rgb],
    ["panelSoft", parse(p.panelSoft).rgb],
    ["panelStrong", parse(p.panelStrong).rgb],
    ["sidebar row, hovered", over(sidebar, p.hover)],
  ];
}

/** The first `--qj-text-muted` after `selector` in tokens.css. */
function tokenAfter(selector: string): string {
  const start = TOKENS_CSS.indexOf(selector);
  assert.ok(start >= 0, `${selector} not found in tokens.css`);
  const match = /--qj-text-muted:\s*(#[0-9a-f]{6})\s*;/i.exec(TOKENS_CSS.slice(start));
  assert.ok(match?.[1], `--qj-text-muted not found after ${selector}`);
  return match[1].toLowerCase();
}

describe("text contrast", () => {
  const themes: Array<[string, ThemePalette, string]> = [
    ["light", LIGHT_PALETTE, ':root[data-theme="light"] {'],
    ["dark", DARK_PALETTE, ":root {"],
  ];

  for (const [name, palette, selector] of themes) {
    it(`${name}: secondary and muted text reach ${AA}:1 on every resting surface`, () => {
      for (const [label, background] of surfaces(palette)) {
        for (const [role, color] of [["text2", palette.text2], ["text3", palette.text3]] as const) {
          const ratio = contrast(parse(color).rgb, background);
          assert.ok(ratio >= AA, `${name} ${role} ${color} on ${label} is ${ratio.toFixed(2)}:1, below ${AA}:1`);
        }
      }
    });

    it(`${name}: tokens.css and the palette agree on the muted colour`, () => {
      assert.equal(tokenAfter(selector), palette.text3.toLowerCase());
    });
  }

  it("keeps muted text a step quieter than secondary text", () => {
    for (const palette of [LIGHT_PALETTE, DARK_PALETTE]) {
      const app = parse(palette.app).rgb;
      assert.ok(contrast(parse(palette.text2).rgb, app) > contrast(parse(palette.text3).rgb, app));
    }
  });
});
