import { describe, expect, it } from "vitest";
import { ErrorCode } from "@qianji/protocol";
import { RpcError } from "@qianji/rpc";
import { asObject, optBool, optNumber, optString, reqString, rethrowRpcError } from "../src/rpc-params.ts";
import {
  base64Url,
  createPkceChallenge,
  escapeHtml,
  fetchWithOAuthRetry,
  renderOAuthCallbackHtml,
  startOAuthLoopbackServer,
} from "../src/bot/connectors/oauth-shared.ts";

describe("host rpc-params", () => {
  it("validates objects, required strings, optional primitives, and numbers", () => {
    expect(asObject(undefined)).toEqual({});
    expect(asObject(null)).toEqual({});
    expect(asObject({ a: 1 })).toEqual({ a: 1 });
    expect(() => asObject(undefined, { allowNullish: false })).toThrow("params must be an object");
    expect(() => asObject(["bad"])).toThrow("params must be an object");

    expect(reqString({ id: "  abc  " }, "id")).toBe("abc");
    expect(reqString({ text: "  hi  " }, "text", { trim: false })).toBe("  hi  ");
    expect(reqString({ raw: "   " }, "raw", { trim: false, allowWhitespace: true })).toBe("   ");
    expect(() => reqString({ id: "   " }, "id")).toThrow("id must be a non-empty string");

    expect(optString({}, "k")).toBeUndefined();
    expect(optString({ k: "  v " }, "k")).toBe("v");
    expect(optString({ k: "   " }, "k")).toBeUndefined();
    expect(optString({ k: null }, "k", { strict: false })).toBeUndefined();
    expect(() => optString({ k: 42 }, "k")).toThrow("k must be a string");

    expect(optBool({}, "flag")).toBeUndefined();
    expect(optBool({ flag: true }, "flag")).toBe(true);
    expect(() => optBool({ flag: "yes" }, "flag")).toThrow("flag must be a boolean");

    expect(optNumber({ seq: 0 }, "seq", { integer: true, min: 0 })).toBe(0);
    expect(() => optNumber({ seq: -1 }, "seq", { integer: true, min: 0 })).toThrow("seq must be a non-negative integer");
    expect(() => optNumber({ limit: 0 }, "limit", { integer: true, min: 1 })).toThrow("limit must be a positive integer");
  });

  it("preserves existing RpcError instances and maps custom error classes", () => {
    const existing = new RpcError(ErrorCode.SessionBusy, "busy");
    expect(() => rethrowRpcError(existing)).toThrow(existing);

    try {
      rethrowRpcError(new Error("forbidden"), () => ErrorCode.PermissionDenied);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(RpcError);
      expect((err as RpcError).code).toBe(ErrorCode.PermissionDenied);
      expect((err as RpcError).message).toBe("forbidden");
    }

    try {
      rethrowRpcError(new Error("boom"));
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(RpcError);
      expect((err as RpcError).code).toBe(ErrorCode.InternalError);
    }
  });
});

describe("bot oauth-shared", () => {
  it("encodes base64url, generates S256 PKCE bundles, and escapes HTML", () => {
    expect(base64Url(Buffer.from([0xfb, 0xff, 0xfe]))).toBe("-__-");
    const pkce = createPkceChallenge();
    expect(pkce.verifier.length).toBeGreaterThan(30);
    expect(pkce.challenge.length).toBeGreaterThan(30);
    expect(pkce.state.length).toBeGreaterThan(20);
    expect(pkce.challenge).not.toBe(pkce.verifier);

    expect(escapeHtml(`<script>"&'</script>`)).toBe("&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;");
    const html = renderOAuthCallbackHtml("Done", "<ok>");
    expect(html).toContain("<h2>Done</h2>");
    expect(html).toContain("<p>&lt;ok&gt;</p>");
  });

  it("handles loopback callback success, state mismatch, and abort cleanly", async () => {
    const messages = {
      errorHeading: "Failed",
      stateMismatchBody: "State mismatch",
      stateMismatchError: "State mismatch error",
      successHeading: "Success",
      successDetail: "Close tab",
      timeoutError: "Timed out",
      abortError: "Aborted",
    };

    const okSession = await startOAuthLoopbackServer({ state: "st-ok", messages });
    try {
      const res = await fetch(`${okSession.redirectUri}?code=auth-123&state=st-ok`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("Success");
      await expect(okSession.codePromise).resolves.toEqual({
        code: "auth-123",
        redirectUri: okSession.redirectUri,
      });
    } finally {
      okSession.close();
    }

    const badSession = await startOAuthLoopbackServer({ state: "st-expected", messages });
    try {
      const res = await fetch(`${badSession.redirectUri}?code=auth-123&state=wrong`);
      expect(res.status).toBe(400);
      await expect(badSession.codePromise).rejects.toThrow("State mismatch error");
    } finally {
      badSession.close();
    }

    const ac = new AbortController();
    const abortedSession = await startOAuthLoopbackServer({ state: "st-abort", signal: ac.signal, messages });
    try {
      ac.abort();
      await expect(abortedSession.codePromise).rejects.toThrow("Aborted");
    } finally {
      abortedSession.close();
    }
  });

  it("merges defaultHeaders, init.headers, and auth headers case-insensitively without concatenating duplicates", async () => {
    const seenHeaders: Array<Record<string, string>> = [];
    let attempt = 0;
    const oauthStore = {
      headers: async () => ({ Authorization: "Bearer tok-1" }),
      onUnauthorized: async () => ({ authorization: "Bearer tok-2" }),
    } as unknown as Parameters<typeof fetchWithOAuthRetry>[0]["oauthStore"];

    const res = await fetchWithOAuthRetry({
      oauthStore,
      serverId: "github",
      url: "https://api.example.test/v1/items",
      missingAuthError: "missing auth",
      defaultHeaders: {
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      init: {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "text/plain",
          authorization: "Bearer old",
        },
      },
      fetchImpl: (async (_input: string | URL | Request, init?: RequestInit) => {
        attempt += 1;
        seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
        return new Response(attempt === 1 ? "unauthorized" : "ok", {
          status: attempt === 1 ? 401 : 200,
        });
      }) as typeof fetch,
    });

    expect(res.status).toBe(200);
    expect(seenHeaders).toHaveLength(2);
    expect(seenHeaders[0]).toEqual({
      accept: "application/json",
      "content-type": "text/plain",
      authorization: "Bearer tok-1",
    });
    expect(seenHeaders[1]).toEqual({
      accept: "application/json",
      "content-type": "text/plain",
      authorization: "Bearer tok-2",
    });
  });
});
