import { normalizePreviewUrl, sanitizePreviewUrl } from "@qianji/protocol";
import { describe, expect, it } from "vitest";

const typed = (input: string) => sanitizePreviewUrl(normalizePreviewUrl(input), "http://127.0.0.1:1420");

describe("preview address bar", () => {
  it("opens a local dev server typed without a scheme", () => {
    expect(typed("localhost:5173")).toBe("http://localhost:5173");
    expect(typed("localhost:3000/app")).toBe("http://localhost:3000/app");
    expect(typed("127.0.0.1:8080")).toBe("http://127.0.0.1:8080");
    expect(typed("[::1]:5173")).toBe("http://[::1]:5173");
  });

  it("defaults other hosts to https", () => {
    expect(typed("example.com/docs")).toBe("https://example.com/docs");
  });

  it("still refuses other schemes, the shell hosts and the app's own origin", () => {
    expect(typed("javascript:alert(1)")).toBeNull();
    expect(typed("file:///etc/hosts")).toBeNull();
    expect(typed("tauri.localhost")).toBeNull();
    expect(typed("127.0.0.1:1420")).toBeNull();
  });
});
