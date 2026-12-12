import type { PluginMarketItem } from "./plugin-methods.ts";

export interface MarketPluginMatch {
  item: PluginMarketItem;
  reason: string;
}

/** Minimal result for conversation cards. Never transport an installation source or action. */
export interface MarketSearchReply {
  type: "qianji-plugin-search";
  matches: Array<Pick<PluginMarketItem, "id" | "version" | "sourceId" | "revision" | "name" | "status" | "sourceName"> & {
    reason: string;
  }>;
}

interface SearchOptions {
  favorites?: readonly string[];
  recommend?: boolean;
  limit?: number;
}

// Expand user intent into terms, never into hard-coded plugin IDs. This works
// for third-party catalogs and does not invent entries when a source is absent.
const concepts = [
  ["去重", "重复", "去掉相同", "相同行", "去除相同", "dedup", "duplicate", "unique"],
  ["空行", "空白行", "多余空格", "trim"],
  ["字数", "多少字", "字符数", "行数", "word count"],
  ["排序", "按顺序", "升序", "降序", "sort"],
  ["表格", "电子表", "工作表", "excel", "xlsx", "csv", "tsv", "spreadsheet"],
  ["markdown", "md"],
  ["格式化", "美化", "排版", "format", "pretty print"],
  ["便笺", "便签", "笔记", "备忘", "记事", "随手记", "记下来", "记一下", "记点", "记住", "小抄", "待办", "todo", "note"],
  ["审查", "评审", "审阅", "看懂改动", "检查代码", "代码检查", "检查变更", "review", "diff"],
  ["回退", "回滚", "还原", "改动前", "撤销修改", "恢复代码", "检查点", "rewind", "rollback", "checkpoint"],
  ["网页", "浏览器", "网站", "web", "html"],
  ["图表", "画图", "流程图", "时序图", "架构图", "思维导图", "mermaid", "plantuml", "diagram"],
  ["主题", "外观", "配色", "皮肤", "护眼", "暗色", "夜间", "深色", "浅色", "换肤", "界面颜色", "theme", "dark mode"],
  ["诊断", "排查", "排错", "报错", "日志", "异常", "log"],
  ["权限", "审批", "授权", "permission"],
  ["侧聊", "分支对话", "另开对话", "旁边聊", "side chat"],
  ["用量", "花费", "消耗", "成本", "费用", "上下文占用", "token", "usage"],
  ["提示词", "提示语", "常用语", "开场白", "快捷指令", "prompt"],
  ["跟踪", "追踪", "进度", "里程碑", "目标", "milestone"],
];

const normalize = (s: string) => s.normalize("NFKC").toLowerCase().trim();
const generic = /(?:请问|有没有|可以|帮忙|帮我|我想|我要|想要|需要|一个|一下|找个|适合|插件|推荐|用来|能够|支持|功能|工具|怎么|如何)/gu;
const lexical = /[a-z0-9]+|[\p{Script=Han}]+/gu;

function searchTerms(text: string) {
  const tokens = new Set<string>();
  for (const word of text.replace(generic, " ").match(lexical) ?? []) {
    if (/^[a-z0-9]/.test(word)) {
      if (word.length > 1) tokens.add(word);
    } else {
      for (let i = 1; i < word.length; i++) tokens.add(word.slice(i - 1, i + 1));
    }
  }
  return [...tokens];
}

// A single substitution, deletion, insertion or transposition. No quadratic
// edit-distance matrix on the renderer's keypress path.
function closeSpelling(a: string, b: string): boolean {
  if (a.length > b.length) return closeSpelling(b, a);
  if (a.length < 4 || b.length - a.length > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) return a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

function matchText(query: string) {
  const words = query.split(/\s+/u);
  const terms = searchTerms(query);
  const english = terms.filter(term => /^[a-z][a-z0-9]{3,31}$/.test(term));
  const intents = concepts.filter(group => group.some(word => /^[a-z]+$/.test(word) ? terms.includes(word) : query.includes(word)));
  return (item: PluginMarketItem) => {
    if (words.some(word => (word === "bot" || word === "agent") && !item.targets.includes(word))) return;
    const title = normalize([item.name, item.id, item.category, ...item.keywords, item.kind === "theme" ? "主题" : ""].join(" "));
    const text = normalize([title, item.description, ...item.capabilities, item.author, item.sourceName, item.usage,
      ...item.targets, item.kind === "builtin" ? "内置" : ""].join(" "));
    const exact = words.every(word => text.includes(word));
    const matches = terms.filter(term => text.includes(term));
    const latin = intents.length ? new Set(text.match(/[a-z0-9]+/g)) : undefined;
    const related = intents.map(group => group.find(word => /^[a-z]+$/.test(word) ? latin?.has(word) : text.includes(word))).filter(Boolean);
    const spelling = !exact && english.length ? title.match(/[a-z][a-z0-9]{3,31}/g)?.find(candidate =>
      english.some(word => !text.includes(word) && closeSpelling(word, candidate))) : undefined;
    const hits = [...new Set([...related, ...matches, spelling].filter(Boolean))];
    if (!exact && !hits.length) return;
    // An explicit keyword such as 去重 is stronger than incidental prose such as 可重复工作流.
    // Apply the title preference to synonyms as well as literal tokens.
    const relatedTitles = related.filter(word => word && title.includes(word)).length;
    const score = (exact ? 1000 : 0) + (query === normalize(item.id) || query === normalize(item.name) ? 500 : 0) +
      (title.includes(query) ? 120 : 0) + related.length * 40 + relatedTitles * 12 + (spelling ? 24 : 0) +
      matches.reduce((sum, term) => sum + (title.includes(term) ? 12 : 4), 0);
    const detail = item.capabilities.find(line => hits.some(hit => hit && normalize(line).includes(hit)));
    return { score, reason: detail || item.description || item.category };
  };
}

function recommendations(items: readonly PluginMarketItem[], favorites: readonly string[]) {
  const saved = new Set(favorites);
  const personal = items.filter(item => saved.has(item.id) || item.status === "installed" || item.status === "update");
  const related = (a: PluginMarketItem, b: PluginMarketItem) =>
    a.id !== b.id && (a.category === b.category || a.keywords.some(key => b.keywords.includes(key)));
  return (item: PluginMarketItem) => {
    const favorite = saved.has(item.id);
    const similar = personal.find(other => saved.has(other.id) && related(item, other)) ||
      personal.find(other => related(item, other));
    const reason = item.status === "update" ? "已安装的插件有新版本" :
      favorite ? "来自你的收藏" : similar ? `与你${saved.has(similar.id) ? "收藏" : "安装"}的「${similar.name}」相关` :
      item.downloadCount ? `${item.downloadCount} 次下载` : item.category;
    const score = (item.status === "update" ? 100 : item.status === "available" ? 65 : 0) +
      (favorite ? 25 : similar ? 20 : 0) + Math.min(15, Math.log2(1 + (item.downloadCount ?? 0)));
    return { score, reason: `${reason} · ${item.description || item.capabilities[0] || item.name}` };
  };
}

export function rankMarketPlugins(
  items: readonly PluginMarketItem[], query: string, options: SearchOptions = {},
): MarketPluginMatch[] {
  const input = normalize(query.slice(0, 360));
  if (!input && !options.recommend) return [];
  const match = input && !options.recommend ? matchText(input) : recommendations(items, options.favorites ?? []);
  const matches = items.flatMap(item => {
    if (options.recommend && item.status === "blocked") return [];
    const result = match(item);
    return result ? [{ item, ...result }] : [];
  });
  return matches.sort((a, b) => b.score - a.score)
    .slice(0, options.limit).map(({ item, reason }) => ({ item, reason }));
}

/** Preserve full/word matches first, then include intent and typo matches. */
export function localMarketSearch(items: readonly PluginMarketItem[], query: string): PluginMarketItem[] {
  if (!query.trim()) return [...items];
  return rankMarketPlugins(items, query).map(({ item }) => item);
}
