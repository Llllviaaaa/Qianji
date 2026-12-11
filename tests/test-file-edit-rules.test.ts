import { fileEditKind, toolFilePath } from "@qianji/protocol";
import { describe, expect, it } from "vitest";
import { sessionEditedPaths } from "../src/lib/sessionEdits";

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
    const edited = sessionEditedPaths([
      {
        id: "a1",
        role: "assistant",
        content: "",
        timestamp: 0,
        toolCalls: [{ id: "t1", name: "apply_patch", args: { patch: "*** Add File: src/c.ts\n+x" }, running: false }],
      },
    ]);
    expect(edited).toEqual(["src/c.ts"]);
  });

  it("counts files written through MCP tools and the other names an editor tool goes by", () => {
    const calls = [
      { name: "mcp__fs__write_file", args: { path: "src/mcp.ts" } },
      { name: "str_replace", args: { file_path: "src/replaced.ts" } },
      { name: "replace", args: { path: "src/swapped.ts" } },
      { name: "write_text_file", args: { path: "src/text.ts" } },
      { name: "writeFile", args: { path: "src/camel.ts" } },
      { name: "mcp__fs__read_file", args: { path: "src/only-read.ts" } },
    ];
    const edited = sessionEditedPaths([
      {
        id: "a1",
        role: "assistant",
        content: "",
        timestamp: 0,
        toolCalls: calls.map((call, index) => ({ ...call, id: `t${index}`, running: false })),
      },
    ]);
    expect(edited).toEqual(["src/mcp.ts", "src/replaced.ts", "src/swapped.ts", "src/text.ts", "src/camel.ts"]);
  });
});
