import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Scan, Send } from "lucide-react";
import { sendChatPrompt, showToast } from "@qianji/client";
import {
  comparisonIssue, cropRegion, pixelPoint, regionBetween, requestCapture,
  reviewUrl, screenshotSource, viewportLabel,
  type Baseline, type Region, type Size, type SnapshotReviewProps,
} from "./snapshotFeedback.ts";
import "./snapshotReview.css";

import { Checklist } from "./Checklist.tsx";
import { checkSize, makeItem, prepareBatch, removeItem, saveRetest, type Book, type ReviewItem } from "./reviewBook.ts";
import { downloadReport } from "./report.ts";

// Only explicit user selections survive closing the pane. No disk or browser storage.
const books = new Map<string, Book>();
let generation = 0;
export function clearSnapshotReviews() {
  generation++;
  books.clear();
}

function remember(key: string, book: Book) {
  books.delete(key);
  if (!book.items.length) return;
  books.set(key, book);
  if (books.size > 6) {
    const first = books.keys().next();
    if (!first.done) books.delete(first.value);
  }
}

interface FrameProps extends SnapshotReviewProps {
  base?: ReviewItem;
  after?: number;
  busy: boolean;
  note: string;
  setNote: (note: string) => void;
  onSubmit: (item: Baseline, send: boolean) => Promise<boolean>;
  onRetest: (item: ReviewItem, updatedAt: number, png: string) => void;
}

function ReviewFrame({ snapshot, activeUrl, viewport, base, after, busy, note, setNote, onSubmit, onRetest }: FrameProps) {
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [selection, setSelection] = useState<Region | null>(null);
  const [error, setError] = useState("");
  const [comparison, setComparison] = useState("");
  const src = screenshotSource(snapshot);
  const url = reviewUrl(snapshot?.url ?? "");
  const matches = url && url === reviewUrl(activeUrl);
  const canSelect = matches && !busy ? size : null;
  const issue = base && comparisonIssue(base, snapshot, activeUrl, viewport, size, after);

  function load(element: HTMLImageElement) {
    const next = { width: element.naturalWidth, height: element.naturalHeight };
    setSize(next);
    if (base && !comparisonIssue(base, snapshot, activeUrl, viewport, next, after)) {
      try {
        setComparison(cropRegion(element, base.region));
      } catch {
        setError("无法生成同一区域的对照图，请重新截图");
      }
    }
  }

  function start(event: PointerEvent<HTMLImageElement>) {
    if (!canSelect || event.button !== 0 || !event.isPrimary) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, ...pixelPoint(event, event.currentTarget.getBoundingClientRect(), canSelect) };
    setSelection(null);
    setError("");
  }

  function update(event: PointerEvent<HTMLImageElement>) {
    if (drag.current?.id !== event.pointerId || !canSelect) return;
    setSelection(regionBetween(drag.current, pixelPoint(event, event.currentTarget.getBoundingClientRect(), canSelect)));
  }

  async function submit(send: boolean) {
    if (!size || !image.current || !selection || !snapshot || !url || !matches || busy || !note.trim()) return;
    try {
      const item = {
        ...size, url, viewport, note: note.trim(), region: selection, updatedAt: snapshot.updatedAt,
        png: cropRegion(image.current, selection),
      };
      if (await onSubmit(item, send)) {
        setSelection(null);
        setNote("");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法生成选区");
    }
  }

  return <>
    {base && <>
      <div className="qj-preview-compare">
        <figure>
          <figcaption>批注时</figcaption>
          <img alt="原始选区" src={"data:image/png;base64," + base.png} />
        </figure>
        <figure>
          <figcaption>最新截图</figcaption>
          {!issue && comparison
            ? <img alt="同址同一区域" src={"data:image/png;base64," + comparison} />
            : <span role="status">{issue || "未获取对照图"}</span>}
        </figure>
      </div>
      {!issue && comparison && snapshot && <div className="qj-preview-tools">
        <small>请核对滚动位置再保存。</small>
        <button type="button" disabled={busy || (base.retest?.updatedAt ?? 0) >= snapshot.updatedAt}
          onClick={() => onRetest(base, snapshot.updatedAt, comparison)}>
          {base.retest?.updatedAt === snapshot.updatedAt ? "已保存本次复测" : base.retest ? "替换上次复测" : "保存复测"}
        </button>
      </div>}
    </>}
    {src && <>
      {!matches && <small role="status">{url ? "截图与预览地址不同，请载入截图地址后再批注。" : "截图缺少可信的页面地址，无法批注。"}</small>}
      <div className="qj-preview-tools">
        <span>{size && size.width + " × " + size.height + " px "}{matches && "· 拖动框选问题"}</span>
        {canSelect && <button className="pid-wb-btn small" type="button" onClick={() => setSelection({ x: 0, y: 0, ...canSelect })}>
          选择整图
        </button>}
      </div>
      <div className="qj-preview-image">
        <img
          ref={image}
          src={src}
          alt="Agent 浏览器截图"
          draggable={false}
          data-selectable={Boolean(canSelect)}
          onLoad={(event) => load(event.currentTarget)}
          onError={() => setError("截图无法读取，请重新请求截图")}
          onPointerDown={start}
          onPointerMove={update}
          onPointerUp={(event) => {
            if (drag.current?.id !== event.pointerId) return;
            update(event);
            drag.current = null;
          }}
          onPointerCancel={() => { drag.current = null; setSelection(null); }}
        />
        {selection && size && <span style={{
          left: selection.x / size.width * 100 + "%", top: selection.y / size.height * 100 + "%",
          width: selection.width / size.width * 100 + "%", height: selection.height / size.height * 100 + "%",
        }} />}
      </div>
      {selection && matches && <>
        <textarea
          aria-label="选区批注" maxLength={1200} rows={2} placeholder="描述这个区域的问题或预期效果"
          disabled={busy} value={note} onChange={(event) => setNote(event.target.value)}
        />
        <div className="qj-preview-tools">
          <span>仅附所选 {selection.width} × {selection.height} px</span>
          <button className="pid-wb-btn small" type="button" disabled={busy} onClick={() => { setSelection(null); setNote(""); }}>取消</button>
          <button type="button" disabled={busy || !note.trim()} onClick={() => void submit(false)}>加入清单</button>
          <button className="pn-primary" type="button" disabled={busy || !note.trim()} onClick={() => void submit(true)}>
            <Send size={12} />发给 Agent
          </button>
        </div>
      </>}
    </>}
    {error && <small role="alert">{error}</small>}
  </>;
}

export function SnapshotReview(props: SnapshotReviewProps) {
  const { sessionKey, snapshot, activeUrl, viewport, onLoadUrl } = props;
  const [book, setBook] = useState<Book>(() => books.get(sessionKey) ?? { items: [] });
  const base = book.items.find(item => item.id === book.focus);
  const [after, setAfter] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ content: "", frame: "", url: "" });
  const [notice, setNotice] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const frame = JSON.stringify([snapshot?.updatedAt, snapshot?.url, activeUrl, viewport]);
  const active = reviewUrl(activeUrl);
  const captured = reviewUrl(snapshot?.url ?? "");
  const hasImage = Boolean(screenshotSource(snapshot));
  if (!active && !hasImage && !book.items.length) return null;

  function change(next: Book) {
    checkSize(next.items);
    remember(sessionKey, next);
    setBook(next);
    setNotice("");
  }

  function update(item: ReviewItem) {
    change({ ...book, items: book.items.map(old => old.id === item.id ? item : old) });
  }

  function reportError(error: unknown) {
    setNotice(error instanceof Error ? error.message : "操作失败，请重试");
  }

  async function send(next: Book, items?: ReviewItem[]) {
    if (busy || (!items && !active)) return false;
    setBusy(true);
    setNotice("");
    const started = Date.now();
    const epoch = generation;
    try {
      const batch = items && prepareBatch(items);
      const sent = await sendChatPrompt(batch?.prompt ?? requestCapture(active ?? "", viewport, base), {
        behavior: "followUp",
        ...(batch ? { attachments: batch.attachments } : {}),
      });
      if (!alive.current || generation !== epoch) return false;
      if (!sent) {
        setNotice("请求未发送，请检查当前会话");
        return false;
      }
      if (items) {
        const ids = new Set(items.filter(item => item.selected).map(item => item.id));
        change({ ...next, items: next.items.map(item => ids.has(item.id) ? { ...item, sent: true, selected: false } : item) });
        setAfter(undefined);
      } else {
        const requestedAt = Math.max(snapshot?.updatedAt ?? 0, started);
        if (base) update({ ...base, requestedAt });
        else setAfter(requestedAt);
      }
      showToast(items ? "已提交所选批注" : "已请求浏览器截图，请等待 Agent 返回", "info");
      return true;
    } catch (e) {
      reportError(e);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(baseline: Baseline, immediately: boolean) {
    const item = makeItem(baseline, crypto.randomUUID());
    const next = { items: [...book.items, item], focus: item.id };
    checkSize(next.items);
    if (immediately) return send(next, [item]);
    change(next);
    setAfter(undefined);
    return true;
  }

  // When there is nothing to review yet, keep capture reachable in the preview menu.
  // As soon as the user requests a capture, show progress, errors and notes here.
  if (props.renderCaptureAction && active && !hasImage && !book.items.length && !draft.content
    && !after && !busy && !notice) {
    return props.renderCaptureAction(() => { void send(book); });
  }

  return <section className="qj-preview-review" aria-label="网页截图验收">
    <div className="qj-preview-tools">
      <Scan size={14} />
      <span title={hasImage ? snapshot?.url : activeUrl}>{hasImage ? "Agent 截图 · " + snapshot?.title : "网页批注"} · {viewportLabel[viewport]}</span>
      {captured && captured !== active && hasImage && (
        <button type="button" className="pid-wb-btn small" onClick={() => onLoadUrl(captured)}>载入此地址</button>
      )}
      {base && base.url !== active
        ? <button type="button" className="pid-wb-btn small" onClick={() => onLoadUrl(base.url)}>载入原地址</button>
        : active && <button
          type="button" className="pid-wb-btn small" onClick={() => void send(book)}
          disabled={busy || Boolean(base && base.viewport !== viewport)}
        >{base ? "同址复测" : hasImage ? "重新截图" : "请 Agent 截图"}</button>}
    </div>
    {base && <div className="qj-preview-tools">
      <span title={base.note}>{base.note}</span>
      <button type="button" onClick={() => change({ items: book.items })} disabled={busy}>清除对照</button>
    </div>}
    {!base && after && (!hasImage || (snapshot?.updatedAt ?? 0) <= after) && <small role="status">等待新的浏览器截图</small>}
    {draft.content && draft.frame !== frame && <div className="qj-preview-tools">
      <small role="status">截图或视口已变化，请重新框选并核对批注。</small>
      <button type="button" className="pid-wb-btn small" onClick={() => setDraft({ content: "", frame, url: activeUrl })}>丢弃草稿</button>
    </div>}
    <ReviewFrame
      key={JSON.stringify([frame, base?.id])}
      note={draft.url === activeUrl ? draft.content : ""}
      setNote={content => setDraft({ content, frame, url: activeUrl })}
      {...props} {...(base && { base })} {...(after != null && { after })} busy={busy} onSubmit={add}
      onRetest={(item, stamp, png) => {
        try { update(saveRetest(item, stamp, png)); } catch (error) { reportError(error); }
      }}
    />
    <Checklist book={book} busy={busy} onUpdate={update}
      onFocus={item => {
        change(item.id === book.focus ? { items: book.items } : { ...book, focus: item.id });
        setAfter(undefined);
      }}
      onRemove={id => change(removeItem(book, id))}
      onSend={() => void send(book, book.items)}
      onExport={() => {
        try { downloadReport(book.items); setNotice("已请求下载勾选的验收记录。"); }
        catch (error) { reportError(error); }
      }}
    />
    {notice && <small role="status">{notice}</small>}
  </section>;
}
