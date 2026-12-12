import { Check, Download, Send, Trash2 } from "lucide-react";
import { locationLabel, selectedItems, type Book, type ReviewItem } from "./reviewBook.ts";
import { viewportLabel } from "./snapshotFeedback.ts";

interface Props {
  book: Book;
  busy: boolean;
  onUpdate: (item: ReviewItem) => void;
  onFocus: (item: ReviewItem) => void;
  onRemove: (id: string) => void;
  onSend: () => void;
  onExport: () => void;
}

export function Checklist({ book, busy, onUpdate, onFocus, onRemove, onSend, onExport }: Props) {
  const selected = selectedItems(book.items);
  if (!book.items.length) return null;
  return <fieldset className="pn-list" disabled={busy} aria-label="验收清单">
    <legend>验收清单 · 已选 {selected.length} / {book.items.length}</legend>
    {book.items.map((item, i) => {
      const { retest } = item;
      return <div key={item.id} className="pn-row" data-focused={book.focus === item.id}>
        <div className="qj-preview-tools">
          <label><input type="checkbox" checked={item.selected} aria-label={"勾选第 " + (i + 1) + " 条"}
            onChange={e => onUpdate({ ...item, selected: e.target.checked })} /> {i + 1}</label>
          <span>{retest?.result ?? "待复测"}{item.sent ? " · 已发送" : ""}</span>
          <button type="button" onClick={() => onFocus(item)} aria-pressed={book.focus === item.id}>
            {book.focus === item.id ? "取消对照" : "对照"}
          </button>
          <button type="button" title="移除本地记录" aria-label={"移除第 " + (i + 1) + " 条"} onClick={() => onRemove(item.id)}>
            <Trash2 size={13} />
          </button>
        </div>
        <p className="pn-origin">{locationLabel(item.url)} · {viewportLabel[item.viewport]}</p>
        <div className="pn-proof">
          <img alt={"第 " + (i + 1) + " 条原始选区"} src={"data:image/png;base64," + item.png} />
          {retest && <img alt={"第 " + (i + 1) + " 条复测选区"} src={"data:image/png;base64," + retest.png} />}
        </div>
        <p className="pn-note">{item.note}</p>
        {retest && <div className="qj-preview-tools">
          <span>核对滚动位置和画面后标记</span>
          {(["已通过", "仍有问题"] as const).map(result =>
            <button type="button" key={result} aria-pressed={retest.result === result}
              onClick={() => onUpdate({ ...item, retest: { ...retest, result: retest.result === result ? "待核对" : result } })}>
              {result === "已通过" && <Check size={12} />}{result}
            </button>)}
        </div>}
      </div>;
    })}
    <small>仅临时保留最近 6 个会话。发送只附勾选的原图选区，导出还会包含复测。请核对图片、路径和批注中的隐私信息。</small>
    <div className="qj-preview-tools">
      <button type="button" disabled={!selected.length} onClick={onExport}><Download size={13} />导出 HTML</button>
      <button type="button" className="pn-primary" disabled={!selected.length} onClick={onSend}>
        <Send size={13} />{selected.some(item => item.sent) ? "含已发项，确认发送" : "发送所选"} ({selected.length})
      </button>
    </div>
  </fieldset>;
}
