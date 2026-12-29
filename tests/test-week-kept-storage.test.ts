import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetKept, keptDraftKey, readKept, sweepKeptDrafts, updateKept } from "../src/kernel/services/keptDraft";

const day = 86_400_000;
const monday = Date.UTC(2026, 11, 21, 9);
const ledger = keptDraftKey("C:\\East\\结算", "review");
const secret = "Bearer " + "f".repeat(30);
const rows = new Map<string, string>();
const storage = {
  get length() { return rows.size; },
  key: (index: number) => Array.from(rows.keys())[index] ?? null,
  getItem: (key: string) => rows.get(key) ?? null,
  setItem: (key: string, value: string) => { rows.set(key, value); },
  removeItem: (key: string) => { rows.delete(key); },
};

beforeEach(() => {
  rows.clear();
  vi.stubGlobal("window", { localStorage: storage });
  vi.spyOn(Date, "now").mockReturnValue(monday);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("one-week local draft retention", () => {
  it("allows daily revisions without extending the original deadline or resurrecting expired text", () => {
    let saved = updateKept(ledger, "周一待核对");
    const deadline = monday + 7 * day;
    expect(saved?.expiresAt).toBe(deadline);
    for (let i = 1; i <= 6; i++) {
      vi.mocked(Date.now).mockReturnValue(monday + i * day);
      sweepKeptDrafts();
      const restored = readKept(ledger);
      expect(restored?.saved).toEqual(saved);
      saved = updateKept(ledger, `已核对第 ${i} 笔`, restored?.saved);
      expect(saved?.expiresAt).toBe(deadline);
    }
    vi.mocked(Date.now).mockReturnValue(deadline - 1);
    expect(readKept(ledger)?.text).toBe("已核对第 6 笔");
    vi.mocked(Date.now).mockReturnValue(deadline);
    expect(readKept(ledger)).toBeUndefined();
    expect(() => updateKept(ledger, "周一继续", saved)).toThrow(/已结束/);
    expect(rows.has(ledger)).toBe(false);
  });

  it("sweeps malformed, expired, blank and sensitive records without touching valid drafts or unrelated data", () => {
    const row = { text: "旧对账单", revision: "old", expiresAt: monday + day };
    const damaged = [
      "{", "null", JSON.stringify({ ...row, revision: null }),
      JSON.stringify({ ...row, text: "  " }), JSON.stringify({ ...row, text: secret }),
      JSON.stringify({ ...row, expiresAt: monday }), JSON.stringify({ ...row, expiresAt: "bad" }),
      JSON.stringify({ ...row, expiresAt: monday + 365 * day }), JSON.stringify({ ...row, revision: "" }),
    ];
    rows.set("unrelated", "unchanged");
    damaged.forEach((value, i) => rows.set(keptDraftKey("/west", String(i)), value));
    updateKept(ledger, "保留此笔");
    sweepKeptDrafts();
    expect([...rows.keys()]).toEqual(["unrelated", ledger]);
    expect(rows.get("unrelated")).toBe("unchanged");
    expect(readKept(ledger)?.text).toBe("保留此笔");
  });

  it("never treats a transient read error as an empty slot or malformed draft", () => {
    updateKept(ledger, "原本的草稿");
    const blocked = vi.spyOn(storage, "getItem").mockImplementation(() => { throw new Error("busy"); });
    sweepKeptDrafts();
    expect(() => updateKept(ledger, "其他窗口的新版本")).toThrow(/未覆盖/);
    blocked.mockRestore();
    expect(readKept(ledger)?.text).toBe("原本的草稿");
  });

  it("isolates same-named workspaces, case-sensitive POSIX paths and different sessions", () => {
    expect(keptDraftKey("c:/east/结算/", "review")).toBe(ledger);
    const scopes = [
      ledger, keptDraftKey("C:/West/结算", "review"), keptDraftKey("C:/East/结算", "refund"),
      keptDraftKey("/finance/结算", "review"), keptDraftKey("/Finance/结算", "review"),
    ];
    scopes.forEach((scope, i) => updateKept(scope, `单据 ${i}`));
    expect(forgetKept(ledger)).toBe(true);
    expect(scopes.map(key => readKept(key)?.text)).toEqual([undefined, "单据 1", "单据 2", "单据 3", "单据 4"]);
  });

  it("never writes a recognized credential and drops the older revision it replaced", () => {
    const saved = updateKept(ledger, "待复核");
    const write = vi.spyOn(storage, "setItem");
    expect(() => updateKept(ledger, secret, saved)).toThrow(/密钥/);
    expect(() => updateKept(ledger, secret)).toThrow(/密钥/);
    expect(write).not.toHaveBeenCalled();
    expect(rows.size).toBe(0);
  });

  it("cancels on clear and prevents an older window from restoring the cancelled draft", () => {
    const previous = updateKept(ledger, "不再保存");
    expect(updateKept(ledger, "  \n", previous)).toBeUndefined();
    expect(() => updateKept(ledger, "继续编辑", previous)).toThrow(/已结束/);
    expect(rows.size).toBe(0);
  });

  it("rejects stale writes, clears and credential edits without removing another window's revision", () => {
    const prior = updateKept(ledger, "待复核");
    const current = updateKept(ledger, "已复核", readKept(ledger)?.saved);
    expect(() => updateKept(ledger, "新增")).toThrow(/另一窗口/);
    for (const edit of ["重新编辑", "", secret]) {
      expect(() => updateKept(ledger, edit, prior)).toThrow(/另一窗口/);
    }
    expect(readKept(ledger)).toEqual({ saved: current, text: "已复核" });
  });

  it("reports a full store and prevents a previous balance from reappearing", () => {
    const prior = updateKept(ledger, "旧余额");
    vi.spyOn(storage, "setItem").mockImplementation(() => { throw new Error("quota"); });
    expect(() => updateKept(ledger, "新余额", prior)).toThrow(/无法/);
    expect(() => updateKept(ledger, "重试")).toThrow(/无法/);
    expect(rows.size).toBe(0);
  });

  it("does not claim cancellation succeeded if storage refused deletion", () => {
    const prior = updateKept(ledger, "待复核");
    vi.spyOn(storage, "removeItem").mockImplementation(() => { throw new Error("locked"); });
    expect(() => updateKept(ledger, "", prior)).toThrow(/无法删除/);
    expect(forgetKept(ledger)).toBe(false);
    expect(readKept(ledger)?.text).toBe("待复核");
  });
});
