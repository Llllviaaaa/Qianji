import { useState } from "react";
import { useFrontendService } from "@qianji/client";
import type { Context } from "@deepseek-ai/cordis";

const KEY = "qianji.bot.localIssues.v1";

interface LocalIssue {
  id: string;
  createdAt: number;
  text: string;
}

type IssueStorage = Pick<Storage, "getItem" | "setItem">;

export function readLocalIssues(storage: IssueStorage): LocalIssue[] {
  const rows: unknown = JSON.parse(storage.getItem(KEY) ?? "[]");
  if (!Array.isArray(rows) || !rows.every((row) => row && typeof row.id === "string"
    && Number.isFinite(row.createdAt) && typeof row.text === "string")) {
    throw new Error("无法读取本机问题记录");
  }
  return rows;
}

export function saveLocalIssue(storage: IssueStorage, text: string): LocalIssue[] {
  const issue = { text, createdAt: Date.now(), id: crypto.randomUUID() };
  const rows = [issue, ...readLocalIssues(storage)];
  storage.setItem(KEY, JSON.stringify(rows));
  const saved = readLocalIssues(storage);
  if (saved[0]?.id !== issue.id || saved[0].text !== text) throw new Error("未能确认保存");
  return saved;
}

export function BotIssueForm({ ctx, onClose }: { ctx?: Context; onClose: () => void }) {
  const navigation = useFrontendService("navigationService", ctx);
  const [draft, setDraft] = useState("");
  const [rows, setRows] = useState<LocalIssue[] | null>(() => {
    if (typeof window === "undefined") return [];
    try { return readLocalIssues(window.localStorage); } catch { return null; }
  });
  const save = () => {
    try {
      const saved = saveLocalIssue(window.localStorage, draft);
      setRows(saved);
      setDraft("");
      navigation?.showToast("已保存到本机「报告问题 → 本机记录」，未上传", "info");
    } catch {
      navigation?.showToast("保存失败，已保留原文。请检查本机存储空间后重试", "error");
    }
  };
  return (
    <>
      <div className="qj-sheet-card-sub">仅保存在本机千机应用内，不会上传。请勿填写密码、密钥等敏感内容。</div>
      <textarea rows={5} value={draft} aria-label="问题描述" onChange={(e) => setDraft(e.target.value)}
        placeholder="请描述你遇到的问题或建议…" className="qj-muse-contract-textarea" />
      <div className="qj-muse-modal-foot">
        <button type="button" className="qj-soft-btn qj-sheet-pill-xs" onClick={onClose}>关闭</button>
        <button type="button" className="qj-muse-blue-pill-btn sm" disabled={!draft.trim()} onClick={save}>
          保存到本机
        </button>
      </div>
      {rows === null && <div role="alert">暂时无法读取本机记录</div>}
      {rows && rows.length > 0 && (
        <div style={{ maxHeight: "26vh", overflow: "auto", overflowWrap: "anywhere" }}>
          <div className="qj-sheet-day-title">本机记录（{rows.length}）</div>
          {rows.map((row) => (
            <details key={row.id} className="qj-sheet-card-sub">
              <summary>{new Date(row.createdAt).toLocaleString("zh-CN")} · #{row.id.slice(0, 8)}</summary>
              <p style={{ whiteSpace: "pre-wrap" }}>{row.text}</p>
              <button type="button" className="qj-bset-text-link" onClick={async () => {
                try {
                  await navigator.clipboard.writeText(row.id);
                  navigation?.showToast("已复制记录编号", "info");
                } catch {
                  navigation?.showToast("无法复制编号，请检查剪贴板权限", "error");
                }
              }}>复制编号</button>
            </details>
          ))}
        </div>
      )}
    </>
  );
}
