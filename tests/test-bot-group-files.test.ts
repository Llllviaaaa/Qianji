import { describe, expect, it } from "vitest";
import { BOT_GROUP_IMAGE_BYTES } from "@qianji/protocol";
import { checkUploads, visionCheck } from "../packages/bot/src/bot-group-files.ts";

describe("group images", () => {
  it("takes an image of exactly the size limit and refuses one byte more", () => {
    const at = Buffer.alloc(BOT_GROUP_IMAGE_BYTES).toString("base64");
    const over = Buffer.alloc(BOT_GROUP_IMAGE_BYTES + 1).toString("base64");
    expect(checkUploads([{ mimeType: "image/png", data: at }])).toHaveLength(1);
    expect(() => checkUploads([{ mimeType: "image/png", data: over }])).toThrow();
  });

  it("sends images only to a model listed as reading them, or to the Anthropic API", async () => {
    const catalog = {
      listProviders: () => [
        { id: "ds", name: "ds", api: "openai-compat", baseUrl: "" },
        { id: "claude", name: "claude", api: "anthropic", baseUrl: "" },
      ],
      listModels: async (provider: string) => (provider === "ds"
        ? [{ id: "chat", input: ["text" as const] }, { id: "vl", input: ["text" as const, "image" as const] }]
        : []),
    };
    const sees = visionCheck(() => catalog);
    expect(await sees({ provider: "ds", model: "chat" })).toBe(false);
    expect(await sees({ provider: "ds", model: "vl" })).toBe(true);
    expect(await sees({ provider: "ds", model: "unlisted" })).toBe(false);
    expect(await sees({ provider: "claude", model: "any" })).toBe(true);
    expect(await visionCheck(() => undefined)({ provider: "ds", model: "vl" })).toBe(false);
  });
});
