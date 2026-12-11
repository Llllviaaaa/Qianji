import { fileEditKind, toolFilePath } from "@qianji/protocol";
import { describe, expect, it } from "vitest";
import { deriveSessionEditedPaths } from "../src/builtin-plugins/code-review/diffUtils";

describe("file edits in tool calls", () => {
  it("recognizes writes and updates, including namespaced MCP file tools", () => {
    expect(["write", "mcp__fs__write_file", "edit", "apply_patch", "read"].map(fileEditKind)).toEqual([
      "written",
      "written",
      "updated",
      "updated",
      null,
    ]);
  });

  it("finds the path in an argument or in an apply_patch body", () => {
    expect(toolFilePath({ target_file: " src/a.ts " })).toBe("src/a.ts");
    expect(toolFilePath({ patch: "*** Begin Patch\n*** Update File: src/b.ts\n@@" })).toBe("src/b.ts");
    expect(toolFilePath({ command: "ls" })).toBeUndefined();
  });

  it("counts apply_patch edits among the files a session changed", () => {
    const edited = deriveSessionEditedPaths([
      {
        id: "a1",
        role: "assistant",
        content: "",
        timestamp: 0,
        toolCalls: [{ id: "t1", name: "apply_patch", args: { patch: "*** Add File: src/c.ts\n+x" }, running: false }],
      },
    ]);
    expect([...edited]).toEqual(["src/c.ts"]);
  });
});
