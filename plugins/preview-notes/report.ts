import { checkSize, locationLabel, selectedItems, type ReviewItem } from "./reviewBook.ts";
import { viewportLabel } from "./snapshotFeedback.ts";

function escape(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
function time(stamp: number) {
  return escape(new Date(stamp).toLocaleString("zh-CN", { hour12: false }));
}

export function reportHtml(items: ReviewItem[], now: number) {
  const records = selectedItems(items);
  if (!records.length) throw new Error("请先勾选要导出的批注");
  checkSize(records);
  const entries = records.map((item, index) => {
    const { retest, region } = item;
    const label = retest?.result ?? "待复测";
    return `<article><h2>${index + 1} · ${escape(label)}</h2>
<p>${escape(item.note)}</p>
<small>${escape(locationLabel(item.url))} · ${escape(viewportLabel[item.viewport])} · 原图 ${item.width} × ${item.height} px<br>
选区 (${region.x}, ${region.y}) · ${region.width} × ${region.height} px</small>
<div><figure><figcaption>批注时 · ${time(item.updatedAt)}</figcaption><img alt="原始选区" src="data:image/png;base64,${item.png}"></figure>
${retest ? `<figure><figcaption>复测时 · ${time(retest.updatedAt)}</figcaption><img alt="复测选区" src="data:image/png;base64,${retest.png}"></figure>` : ""}</div>
</article>`;
  });
  const passed = records.filter(item => item.retest?.result === "已通过").length;
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>千机 · 网页验收记录</title>
<style>
body{max-width:960px;margin:auto;padding:4vw;font:16px/1.65 system-ui,sans-serif;color:#202a39;overflow-wrap:anywhere}
h1{font-size:26px}h2{font-size:17px}p{white-space:pre-wrap}small,figcaption{font-size:13px;color:#49576a}
article{margin-top:24px;border-top:1px solid #ced5dd;break-inside:avoid}div{display:flex;gap:16px;flex-wrap:wrap}figure{margin:12px 0;flex:1 1 280px;min-width:0}img{max-width:100%;outline:1px solid #ced5dd}
</style><h1>网页验收记录</h1>
<small>${time(now)} · 共 ${records.length} 项 · 人工确认通过 ${passed} 项<br>仅含勾选的图片选区与批注。页面地址已省略查询参数与片段。</small>
${entries.join("\n")}</html>`;
}

export function downloadReport(items: ReviewItem[]) {
  const now = Date.now();
  const url = URL.createObjectURL(new Blob([reportHtml(items, now)], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a");
  try {
    link.download = "qianji-preview-" + now + ".html";
    link.href = url;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}
