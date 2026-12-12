import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { agentBrowserFromMessages, agentBrowserFromResult } from "../src/lib/toolPanels";
import { toolResultOf } from "../src/lib/transcript";
import { SnapshotReview } from "../plugins/preview-notes/SnapshotReview";
import {
  comparisonIssue, cropRegion, feedbackForRegion, pixelPoint, regionBetween, requestCapture,
  reviewUrl, screenshotSource, type Baseline,
} from "../plugins/preview-notes/snapshotFeedback";
import type { ImageContent, UiMessage } from "../src/types";

const url = "https://example.org/products?view=small#buy";
const shot: ImageContent = { type: "image", mimeType: "image/png", data: "YWJj" };
const snapshot = { url, title: "Example", screenshot: shot, updatedAt: 123 };
const baseline: Baseline = {
  width: 1000, height: 800, url, viewport: "mobile", updatedAt: 120, png: "ZA==",
  region: { x: 15, y: 34, width: 125, height: 24 }, note: "购买按钮遮挡文字",
};

afterEach(() => vi.unstubAllGlobals());

describe("web-preview browser receipts", () => {
  const result = toolResultOf({
    seq: 1, ts: new Date(123).toISOString(), type: "tool-result",
    data: { callId: "b1", name: "browser_screenshot", content: [
      { type: "text", text: "Screenshot captured.\nURL: " + url + "\nTitle: Example" }, shot,
    ] },
  }).result;
  function restored(address: string): UiMessage[] {
    return [{
      role: "assistant", id: "a1", content: "", timestamp: 100, toolCalls: [
        { id: "b1", name: "browser_screenshot", result: result.text, images: result.images, args: {}, running: false, finishedAt: 123 },
        { id: "b2", name: "browser_inspect", result: "URL: " + address + "\nTitle: Changed", args: {}, running: false, finishedAt: 200 },
      ],
    }];
  }

  it("links each real tool screenshot to its own URL in live and replayed messages", () => {
    expect(agentBrowserFromResult(result, null)).toEqual(snapshot);
    expect(agentBrowserFromMessages(restored(url))).toEqual(snapshot);
    expect(agentBrowserFromResult({ text: "URL: " + url + "\nTitle: Changed", finishedAt: 200 }, snapshot)).toBe(snapshot);
    expect(agentBrowserFromResult({ isError: true, images: [shot] }, snapshot)).toBe(snapshot);
  });

  it("does not carry a stale image to another URL or trust links in the page text", () => {
    const other = "https://example.org/orders";
    expect(agentBrowserFromResult({ details: { url: other } }, snapshot)?.screenshot).toBeUndefined();
    expect(agentBrowserFromMessages(restored(other))?.screenshot).toBeUndefined();
    expect(agentBrowserFromResult({ text: "Page text:\nURL: " + other + "\nTitle: Bad", images: [shot] }, snapshot)?.url).toBe("about:blank");
  });

  it("keeps parallel browser results in completion order and invalidates same-URL tab switches", () => {
    const calls = restored(url)[0].toolCalls ?? [];
    const other = "https://example.org/orders";
    const newer = { ...calls[0], id: "b3", result: "URL: " + other + "\nTitle: Orders", finishedAt: 300 };
    const replay = (toolCalls: typeof calls) => agentBrowserFromMessages([{ ...restored(url)[0], toolCalls }]);
    expect(replay([newer, ...calls])).toMatchObject({ url: other, updatedAt: 300, screenshot: shot });
    const switched = { ...calls[1], name: "browser_tabs" };
    expect(replay([calls[0], switched])?.screenshot).toBeUndefined();
    const stale = { ...result, finishedAt: 122, text: newer.result };
    expect(agentBrowserFromResult(stale, snapshot, "browser_navigate")).toBe(snapshot);
    expect(agentBrowserFromResult({ ...result, details: { url: other } }, null)?.screenshot).toBeUndefined();
  });

  it("rejects shell addresses, credentials, unsupported image formats and scripts", () => {
    for (const address of ["https://tauri.localhost", "https://a.ipc.localhost", "file:///test", "https://user:pw@example.org", "javascript:alert(1)"]) {
      expect(reviewUrl(address)).toBeNull();
      expect(() => requestCapture(address, "desktop")).toThrow();
    }
    expect(screenshotSource({ ...snapshot, screenshot: { ...shot, mimeType: "image/svg+xml" } })).toBeNull();
  });
});

describe("web-preview region feedback", () => {
  it("clamps a reverse drag to the scaled image, using native coordinates", () => {
    const rect = { left: 10, top: 25, width: 250, height: 200 };
    const start = pixelPoint({ clientX: 285, clientY: 220 }, rect, baseline);
    const end = pixelPoint({ clientX: -10, clientY: 35 }, rect, baseline);
    expect(regionBetween(start, end)).toEqual({ x: 0, y: 40, width: 1000, height: 740 });
    expect(regionBetween(start, start)).toBeNull();
  });

  it("copies just the selected pixels, never the full image, and sends an actual PNG attachment", () => {
    const drawImage = vi.fn();
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toDataURL: () => "data:image/png;base64,ZA==" };
    vi.stubGlobal("document", { createElement: () => canvas });
    const source = { naturalWidth: 1000, naturalHeight: 800, src: screenshotSource(snapshot) } as HTMLImageElement;
    const png = cropRegion(source, baseline.region);
    expect(drawImage).toHaveBeenCalledWith(source, 15, 34, 125, 24, 0, 0, 125, 24);
    expect(canvas).toMatchObject({ width: 125, height: 24 });
    expect(() => cropRegion(source, { ...baseline.region, x: 999 })).toThrow();
    const feedback = feedbackForRegion({ ...baseline, png });
    expect(feedback.attachment).toMatchObject({ kind: "image", mimeType: "image/png", data: "ZA==", size: 1 });
    expect(feedback.attachment.data).not.toBe(shot.data);
    for (const text of [url, "移动端 390px", "1000 × 800", "(15, 34)", baseline.note]) expect(feedback.prompt).toContain(text);
  });

  it("compares only new captures at the original address, viewport and dimensions", () => {
    expect(comparisonIssue(baseline, snapshot, url, "mobile", baseline)).toBeNull();
    expect(comparisonIssue(baseline, snapshot, url, "mobile", baseline, 124)).toContain("等待");
    expect(comparisonIssue({ ...baseline, requestedAt: 124 }, snapshot, url, "mobile", baseline)).toContain("等待");
    expect(comparisonIssue(baseline, { ...snapshot, updatedAt: 120 }, url, "mobile", baseline)).toContain("等待");
    expect(comparisonIssue(baseline, { ...snapshot, url: url + "2" }, url, "mobile", baseline)).toContain("浏览器地址");
    expect(comparisonIssue(baseline, snapshot, url + "2", "mobile", baseline)).toContain("预览地址");
    expect(comparisonIssue(baseline, snapshot, url, "desktop", baseline)).toContain("切回");
    expect(comparisonIssue(baseline, snapshot, url, "mobile", { ...baseline, width: 800 })).toContain("尺寸");
    expect(requestCapture(url, baseline.viewport, baseline)).toContain(url);
    expect(() => requestCapture(url + "2", baseline.viewport, baseline)).toThrow();
  });

  it("shows the capture source, mismatches and a manual capture request", () => {
    const props = { sessionKey: "s1", activeUrl: url, viewport: "responsive" as const, onLoadUrl: vi.fn() };
    expect(renderToStaticMarkup(<SnapshotReview {...props} snapshot={null} />)).toContain("请 Agent 截图");
    expect(renderToStaticMarkup(<SnapshotReview {...props} snapshot={snapshot} />)).toContain("拖动框选问题");
    const stale = renderToStaticMarkup(<SnapshotReview {...props} snapshot={{ ...snapshot, url: url + "2" }} />);
    expect(stale).toContain("截图与预览地址不同");
    expect(stale).not.toContain("发给 Agent");
  });
});
