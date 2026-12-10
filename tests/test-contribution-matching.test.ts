import { findFileViewer, matchesNamePattern } from "@qianji/protocol";
import { describe, expect, it } from "vitest";

describe("plugin contribution matching", () => {
  it("claims tool names exactly, by `*`, or by prefix", () => {
    expect(matchesNamePattern(["sqlite_query"], " sqlite_query ")).toBe(true);
    expect(matchesNamePattern(["sqlite_*"], "sqlite_exec")).toBe(true);
    expect(matchesNamePattern(["*"], "bash")).toBe(true);
    expect(matchesNamePattern(["", "  "], "bash")).toBe(false);
    expect(matchesNamePattern(["sqlite_*"], "bash")).toBe(false);
    expect(matchesNamePattern(["Bash"], "bash")).toBe(false);
  });

  it("claims files by extension or MIME type, first viewer winning", () => {
    const viewers = [
      { id: "db", extensions: [".sqlite", "DB"] },
      { id: "image", mimeTypes: ["image/*", ""] },
      { id: "csv", mimeTypes: ["text/csv"], extensions: ["csv"] },
    ];
    expect(findFileViewer(viewers, "data/App.SQLITE")?.id).toBe("db");
    expect(findFileViewer(viewers, "x.db")?.id).toBe("db");
    expect(findFileViewer(viewers, "photo", "image/PNG")?.id).toBe("image");
    expect(findFileViewer(viewers, "table.txt", "text/csv")?.id).toBe("csv");
    expect(findFileViewer(viewers, "README")).toBeUndefined();
    expect(findFileViewer(viewers, "notes.txt", "")).toBeUndefined();
  });
});
