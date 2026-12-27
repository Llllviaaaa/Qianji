export const EXAMPLE = "请从下面的交接记录里找出还没完成的事，列出负责人、截止时间和原文依据。\n\n小林周五前核对报价，小周周三前补齐发票。小陈已经发出了会议纪要。";
export const SUMMARY = "请概括附件的主要内容，每个要点附上文件名和原文依据。只读取，不修改。若无法读取，请说明原因。";

// The editable template can survive a reload without its attachment.
export function needsSummaryFile(text: string, hasFiles: boolean) {
  return !hasFiles && text.includes(SUMMARY);
}
