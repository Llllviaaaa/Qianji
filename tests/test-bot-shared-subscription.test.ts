import { describe, expect, it } from "vitest";
import { holdSharedSubscription } from "../src/builtin-plugins/bot-mode/sharedSubscription";
import { botSettingsPageId, botSettingsTabOfPage } from "../src/builtin-plugins/bot-mode/botSettingsNavigator";

describe("shared Bot subscriptions", () => {
  it("starts once for every view that holds it and stops with the last one", () => {
    const owner = {};
    let started = 0;
    let stopped = 0;
    const start = () => {
      started += 1;
      return () => { stopped += 1; };
    };
    const stage = holdSharedSubscription(owner, "runtime", start);
    const page = holdSharedSubscription(owner, "runtime", start);
    expect(started).toBe(1);
    stage();
    stage();
    expect(stopped).toBe(0);
    page();
    expect(stopped).toBe(1);
    const again = holdSharedSubscription(owner, "runtime", start);
    expect(started).toBe(2);
    again();
    expect(stopped).toBe(2);
  });

  it("keeps different clients and different names apart", () => {
    let started = 0;
    const start = () => { started += 1; return () => undefined; };
    const a = holdSharedSubscription({}, "runtime", start);
    const b = holdSharedSubscription({}, "runtime", start);
    const owner = {};
    const c = holdSharedSubscription(owner, "runtime", start);
    const d = holdSharedSubscription(owner, "computer", start);
    expect(started).toBe(4);
    for (const release of [a, b, c, d]) release();
  });
});

describe("Bot pages in Settings", () => {
  it("names a section as a page and reads it back from the resolved page id", () => {
    expect(botSettingsPageId("connectors")).toBe("bot:connectors");
    expect(botSettingsTabOfPage("bot:connectors")).toBe("connectors");
    // Keys are shared. Plugin preferences have their own page in the 分身 group.
    expect(botSettingsPageId("models")).toBe("providers");
    expect(botSettingsPageId("plugins")).toBe("bot:plugins");
    expect(botSettingsTabOfPage("plugin:bot:plugins")).toBe("plugins");
    expect(botSettingsTabOfPage("plugin:bot:connectors")).toBe("connectors");
    expect(botSettingsTabOfPage("providers")).toBeNull();
    expect(botSettingsTabOfPage("plugin:slots")).toBeNull();
    expect(botSettingsTabOfPage(null)).toBeNull();
  });
});
