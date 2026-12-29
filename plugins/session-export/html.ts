import type { Passage, Transcript } from "./transcript.ts";

const time = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export const displayTime = (stamp: number) => stamp > 0 ? time.format(stamp) : "";
export const speaker = (passage: Passage) => passage.role === "user" ? "你" : "千机";

function escape(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

// No Markdown/HTML renderer. The only links are numeric fragment ids generated here.
function prose(value: string): string {
  const blocks: string[] = [];
  let code = false;
  let lines: string[] = [];
  const flush = () => {
    const body = escape(lines.join("\n"));
    if (body) blocks.push(code ? "<pre><code>" + body + "</code></pre>" : '<div class="prose">' + body + "</div>");
    lines = [];
  };
  for (const line of value.split(/\r?\n/)) {
    if (/^\s*\x60{3}[^ \x60]*\s*$/.test(line)) {
      flush();
      code = !code;
    } else {
      lines.push(line);
    }
  }
  flush();
  return blocks.join("\n");
}

const STYLE = String.raw`
:root{color-scheme:light dark;--bg:#fff;--ink:#172331;--sub:#506375;--line:#d7e0e6;--accent:#006a64;--code:#f3f6f8}
@media(prefers-color-scheme:dark){:root{--bg:#171a20;--ink:#eaedf1;--sub:#b2bec9;--line:#353f4a;--accent:#72e0ca;--code:#202730}}
*{box-sizing:border-box}body{margin:auto;max-width:52rem;padding:clamp(18px,5vw,56px);background:var(--bg);color:var(--ink);
font:16px/1.8 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
h1,h2,h3{line-height:1.45;margin:0 0 .6rem;break-after:avoid}h1{font-size:1.85rem}h2{font-size:1.1rem}h3{font-size:.95rem}
header p,time,section>a{font-size:.85rem;font-weight:400;color:var(--sub)}time{margin-left:.8em}
nav,section{margin-top:1.8rem;padding-top:1.6rem;border-top:1px solid var(--line)}
li{margin:.35rem 0}ol{padding-left:1.7rem}a{color:var(--accent);text-underline-offset:.18em}
article{margin:1.4rem 0}article.user{border-left:3px solid var(--accent);padding-left:1rem}article.user h3{color:var(--accent)}
.prose,pre{white-space:pre-wrap;tab-size:4;orphans:3;widows:3}pre{padding:1rem;background:var(--code);font-size:.88rem;line-height:1.6}
@page{margin:18mm}@media print{:root{color-scheme:light;--bg:white;--ink:black;--sub:#444;--accent:#234;--code:#fff;--line:#aaa}
body{padding:0;max-width:none;font-size:11pt}section>a{display:none}a{text-decoration:none}pre{border:1px solid var(--line)}}
`;

export function renderDocument(source: Transcript, generated: number): string {
  const title = escape(source.title);
  const menu = source.replyOnly ? [] : source.turns.map((turn, i) => {
    const first = (turn.passages[0]?.text ?? "").replace(/\s+/g, " ").trim();
    const label = first.length > 58 ? first.slice(0, 57) + "…" : first;
    return '<li><a href="#turn-' + (i + 1) + '">' + escape(label) + "</a></li>";
  });
  const body = source.turns.map((turn, i) => {
    if (source.replyOnly) return prose(turn.passages[0]?.text ?? "");
    const parts = turn.passages.map(part => {
      const role = part.role === "user" ? "user" : "assistant";
      return '<article class="' + role + '"><h3>' + speaker(part) + "<time>" + displayTime(part.timestamp)
        + "</time></h3>" + prose(part.text) + "</article>";
    });
    return '<section id="turn-' + (i + 1) + '"><h2>第 ' + (i + 1) + " 轮</h2>" + parts.join("\n")
      + '<a href="#toc">返回目录 ↑</a></section>';
  });
  return [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">',
    '<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1">',
    "<title>" + title + "</title><style>" + STYLE + "</style></head><body>",
    source.replyOnly ? "<header><h1>" + title + "</h1></header>" :
      "<header><h1>" + title + "</h1><p>千机 · " + body.length + " 轮对话 · 导出于 " + displayTime(generated) + "</p></header>",
    source.replyOnly ? "" : '<nav id="toc"><h2>目录</h2><ol>' + menu.join("\n") + "</ol></nav>",
    "<main>", ...body, "</main></body></html>",
  ].join("\n");
}
