import { describe, expect, it } from "vitest";
import { cloudApiBase } from "../src/bot/connectors/api-base.ts";

describe("cloudApiBase", () => {
  it("prefers the override, then the environment variable, then the public endpoint", () => {
    const env = { QIANJI_GMAIL_API_BASE: "http://env.test/gmail/" };
    expect(cloudApiBase("gmail", "http://override.test//", env)).toBe("http://override.test");
    expect(cloudApiBase("gmail", undefined, env)).toBe("http://env.test/gmail");
    expect(cloudApiBase("gmail", undefined, {})).toBe("https://gmail.googleapis.com/gmail/v1");
  });

  it("ignores blank overrides and blank environment values", () => {
    expect(cloudApiBase("github", "  ", { QIANJI_GITHUB_API_BASE: "" })).toBe("https://api.github.com");
    expect(cloudApiBase("notion", undefined, {})).toBe("https://api.notion.com/v1");
  });
});
