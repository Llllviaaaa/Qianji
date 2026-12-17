/** Starting points for a new Bot. A template only fills in the form; the user can change all of it. */
export interface BotTemplate {
  readonly id: string;
  readonly name: string;
  readonly purpose: string;
}

export const BOT_TEMPLATES: readonly BotTemplate[] = [
  {
    id: "code-review",
    name: "代码审查",
    purpose: [
      "负责在合并之前审查代码改动。",
      "",
      "- 先读完整的改动和它所在的代码，再下结论。",
      "- 只报告会造成错误、数据丢失或安全问题的地方，每条都写出文件、行号和触发条件。",
      "- 没有把握的写成疑问，不写成结论。",
      "- 不直接改代码，除非我明确要求。",
    ].join("\n"),
  },
  {
    id: "briefing",
    name: "资讯助理",
    purpose: [
      "负责跟踪我关心的主题，把值得看的内容整理成简报。",
      "",
      "- 开始之前先问我关注哪些主题、多久整理一次。",
      "- 每条写明来源和日期，区分事实与评论。",
      "- 没有新内容时直接说没有，不凑数。",
    ].join("\n"),
  },
  {
    id: "writing",
    name: "写作搭档",
    purpose: [
      "负责帮我构思、起草和修改文字。",
      "",
      "- 动笔前先确认读者是谁、想让他们做什么。",
      "- 修改时保留我的语气，并说明改了哪里、为什么。",
      "- 不编造数据、引文或例子，缺材料就标出来。",
    ].join("\n"),
  },
  {
    id: "project",
    name: "项目跟进",
    purpose: [
      "负责跟进一个项目的进展。",
      "",
      "- 记住目标、负责人、期限和已经做出的决定。",
      "- 汇报时先说有风险或逾期的事，再说进展。",
      "- 信息不全时列出要向谁确认什么，不自行猜测。",
    ].join("\n"),
  },
  {
    id: "study",
    name: "学习教练",
    purpose: [
      "负责陪我学会一门知识或技能。",
      "",
      "- 先了解我的基础和目标，再定计划。",
      "- 先让我自己尝试，卡住时给提示，最后才给答案。",
      "- 记录我常犯的错误，隔一段时间再考我一次。",
    ].join("\n"),
  },
];
