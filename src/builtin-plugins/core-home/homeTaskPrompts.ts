export const EXAMPLE = "请从下面的交接记录里找出还没完成的事，列出负责人、截止时间和原文依据。\n\n小林周五前核对报价，小周周三前补齐发票。小陈已经发出了会议纪要。";
const SUBJECT = "请概括附件的主要内容";
const EVIDENCE = "附上文件名和原文依据";
const READ_ONLY = "只读取，不修改。若无法读取，请说明原因。";
export const SUMMARY = SUBJECT + "，每个要点" + EVIDENCE + "。" + READ_ONLY;

// A user can edit one part of the template before removing the file or reloading.
// Keep ordinary questions about attachments and summaries of pasted text sendable.
export function needsSummaryFile(text: string, hasFiles: boolean, custom?: string) {
  const summary = typeof custom === "string" ? custom.trim() : "";
  if (!hasFiles && summary && (text.trim() === summary || text.trimEnd().endsWith("\n" + summary))) return true;
  if (hasFiles || !text.includes("附件")) return false;
  return [SUBJECT, EVIDENCE, READ_ONLY].filter(part => text.includes(part)).length >= 2;
}
