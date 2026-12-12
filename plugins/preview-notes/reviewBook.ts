import { feedbackForRegion, reviewUrl, type Baseline } from "./snapshotFeedback.ts";

export type Outcome = "待复测" | "待核对" | "已通过" | "仍有问题";
export interface ReviewItem extends Baseline {
  id: string;
  selected: boolean;
  sent: boolean;
  retest?: { updatedAt: number; png: string; result: Exclude<Outcome, "待复测"> };
}
export type Book = { items: ReviewItem[]; focus?: string };

export function locationLabel(url: string) {
  const safe = reviewUrl(url);
  if (!safe) throw new Error("页面地址不可用");
  const parsed = new URL(safe);
  return parsed.origin + parsed.pathname;
}

export function selectedItems(items: ReviewItem[]) {
  return items.filter(item => item.selected);
}

function validateImage(png: string) {
  if (!png || png.length > 4 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(png) || png.length % 4 !== 0) {
    throw new Error("选区图片不可用，请重新框选");
  }
}

export function checkSize(items: ReviewItem[]) {
  if (items.length > 12) throw new Error("清单已满，请先导出并移除部分记录");
  let data = 0;
  for (const item of items) {
    validateImage(item.png);
    if (item.retest) validateImage(item.retest.png);
    data += item.png.length + (item.retest?.png.length ?? 0);
  }
  if (data > 16 * 1024 * 1024) throw new Error("清单图片超过 12 MiB，请先导出并移除部分记录");
}

// The original URL is used only for matching and explicit navigation, never in a batch or report.
export function prepareBatch(items: ReviewItem[]) {
  const chosen = selectedItems(items);
  if (!chosen.length) throw new Error("请先勾选要发送的批注");
  checkSize(chosen);
  if (chosen.length > 6 || chosen.reduce((n, item) => n + item.png.length, 0) > 8 * 1024 * 1024) {
    throw new Error("每批最多 6 张，合计 6 MiB，请分批勾选");
  }
  const notes = chosen.map((item, index) => {
    if (!item.note.trim() || item.note.length > 1200) throw new Error("每条批注须在 1 至 1200 字之间");
    const feedback = feedbackForRegion({ ...item, url: locationLabel(item.url) });
    const path = "preview-" + (index + 1) + "-" + item.updatedAt + ".png";
    return { text: "附件 " + (index + 1) + " · " + path + "\n" + feedback.prompt,
      image: { ...feedback.attachment, fileName: path, path } };
  });
  return {
    prompt: ["以下是我的网页验收批注。请逐条核查并反馈结果。地址省略了查询参数和片段。", ...notes.map(n => n.text)].join("\n\n"),
    attachments: notes.map(n => n.image),
  };
}

export function makeItem(base: Baseline, id: string): ReviewItem {
  return { ...base, id, selected: true, sent: false };
}

export function saveRetest(item: ReviewItem, updatedAt: number, png: string): ReviewItem {
  validateImage(png);
  if (!Number.isFinite(updatedAt) || updatedAt <= Math.max(item.updatedAt, item.requestedAt ?? 0, item.retest?.updatedAt ?? 0)) {
    throw new Error("请先获取一张新截图");
  }
  return { ...item, retest: { updatedAt, png, result: "待核对" } };
}

export function removeItem(book: Book, id: string): Book {
  return { items: book.items.filter(item => item.id !== id),
    ...(book.focus && book.focus !== id ? { focus: book.focus } : {}) };
}
