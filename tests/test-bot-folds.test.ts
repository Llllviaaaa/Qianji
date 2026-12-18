/** Which Bots the sidebar folds, and that the choice survives a restart. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allBotsFolded, readBotFolds, withBotsFolded } from "../src/builtin-plugins/bot-mode/botFoldsModel";

describe("Bot folds", () => {
  beforeEach(() => {
    const items = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("starts with every Bot open", () => {
    expect(readBotFolds()).toEqual({});
  });

  it("folds and opens Bots, and reads the same set back after a restart", () => {
    const folded = withBotsFolded({}, ["a", "b"], true);
    expect(folded).toEqual({ a: true, b: true });
    const opened = withBotsFolded(folded, ["a"], false);
    expect(opened).toEqual({ b: true });
    expect(readBotFolds()).toEqual({ b: true });
  });

  it("ignores damaged storage", () => {
    window.localStorage.setItem("qianji.bot.folded", "{oops");
    expect(readBotFolds()).toEqual({});
    window.localStorage.setItem("qianji.bot.folded", JSON.stringify(["a", 3, null]));
    expect(readBotFolds()).toEqual({ a: true });
  });

  it("counts as all folded only when there is something and all of it is folded", () => {
    expect(allBotsFolded({}, [])).toBe(false);
    expect(allBotsFolded({ a: true }, ["a", "b"])).toBe(false);
    expect(allBotsFolded({ a: true, b: true }, ["a", "b"])).toBe(true);
  });
});
