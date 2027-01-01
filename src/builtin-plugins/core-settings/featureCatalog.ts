import type { PluginInfo } from "@qianji/protocol";
import {
  Activity, BookMarked, BookOpen, Boxes, CalendarClock, ChartPie, CircleHelp, GitCompare, GitFork, Globe,
  History, KeyRound, ListChecks, MessagesSquare, Monitor, MousePointer2, PanelsTopLeft, Quote, RotateCcw, Shield, Sparkles,
  Target, Terminal, Unplug, Workflow, type LucideIcon,
} from "lucide-react";

export const COMMON = "常用功能";
export const CHAT = "对话与消息";
export const TASKS = "任务与自动化";
export const DEV = "开发工具";
export const EXTENSIONS = "扩展";

interface Feature {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly group: string;
  readonly icon: LucideIcon;
  readonly keywords?: string;
}

const core: readonly Feature[] = [
  { id: "memory", label: "记忆", group: COMMON, icon: BookMarked,
    subtitle: "管理千机在不同对话中记住的个人偏好和项目约定。", keywords: "长期记忆 全局 项目记忆 记住 偏好 记忆管理" },
  { id: "prompt-context", label: "技能", group: COMMON, icon: BookOpen,
    subtitle: "把常用的工作步骤保存为技能，在对话中输入 /skill 调用。", keywords: "skills 技能管理 斜杠命令 创建技能" },
  { id: "mcp", label: "MCP 服务", group: COMMON, icon: Unplug,
    subtitle: "连接本地程序或远程服务，让千机在对话中使用它们提供的工具。", keywords: "服务器 外部工具 接入服务 添加服务 连接器 HTTP STDIO 环境变量 请求头" },
  { id: "browser", label: "浏览器操作", group: COMMON, icon: Globe,
    subtitle: "选择千机操作网页时使用的浏览器，以及是否保留登录状态。", keywords: "无头 后台 静默 登录态 隔离 Cookie Chrome Edge 可执行路径 headless 网页点击 提交" },
  { id: "computer", label: "电脑控制", group: COMMON, icon: Monitor,
    subtitle: "管理千机操作本机应用时可以使用的输入方式。", keywords: "桌面控制 后台操作 鼠标 键盘 键鼠 屏幕 控制前确认" },
  { id: "sandbox", label: "文件与命令", group: COMMON, icon: Shield,
    subtitle: "设置文件写入范围，以及执行终端命令时的确认规则。", keywords: "沙箱 安全 权限 免确认 白名单 工作区目录外 写保护 bash PowerShell" },
  { id: "intelligent-ui", label: "交互卡片", group: CHAT, icon: PanelsTopLeft,
    subtitle: "允许千机在回复里加入可操作的表单、计算器和图表。", keywords: "交互式界面 render_ui 画布 小应用" },
  { id: "plan", label: "任务计划", group: TASKS, icon: ListChecks,
    subtitle: "让千机在处理复杂任务时列出步骤，随进度标记已完成的工作。", keywords: "计划表 待办 分步 步骤 看板 任务进度" },
  { id: "schedule", label: "定时任务", group: TASKS, icon: CalendarClock,
    subtitle: "让千机在指定时间或按周期运行任务。要按时运行，请保持千机和电脑处于运行状态。", keywords: "计划任务 预定任务 自动执行 定时提醒 定期 周期 闹钟 cron" },
  { id: "checkpoints", label: "代码快照", group: DEV, icon: History,
    subtitle: "在可写任务开始前保存 Git 快照，方便查看差异和恢复文件。", keywords: "检查点 还原 备份 保存版本 代码回退" },
  { id: "subagents", label: "子智能体", group: TASKS, icon: GitFork,
    subtitle: "控制千机拆分任务后可以同时工作的助手数量。", keywords: "多智能体 协作 并发 并行 子任务" },
  { id: "hooks", label: "自动化脚本", group: TASKS, icon: Terminal,
    subtitle: "在任务开始、工具调用或任务完成时运行指定命令。", keywords: "钩子 生命周期 hooks 环境变量 阻塞" },
];

// Names in the rail describe the feature. The manifest owns the fields and their defaults.
const bundled: readonly Feature[] = [
  { id: "permission", label: "权限审批", group: COMMON, icon: KeyRound,
    subtitle: "选择审批时的授权方式和风险提示，查看或撤销已保存的授权。" },
  { id: "quick-prompts", label: "首页快捷指令", group: CHAT, icon: Sparkles,
    subtitle: "选择新对话首页显示的指令，也可以添加自己常用的提示词。", keywords: "快捷操作 首页按钮 常用指令 快捷提问 开场白 预设 自定义按钮 模板" },
  { id: "message-actions", label: "消息操作", group: CHAT, icon: Quote,
    subtitle: "选择每条回复下方显示的快捷操作。" },
  { id: "question", label: "提问与确认", group: CHAT, icon: CircleHelp,
    subtitle: "遇到需要你决定的细节时，千机可以先提问再继续。", keywords: "问卷 追问" },
  { id: "session-usage", label: "用量与费用", group: CHAT, icon: ChartPie,
    subtitle: "设置对话费用的显示和换算方式。这里的选择不会改变实际计费。", keywords: "消耗 成本 统计 花费 多少钱 上下文 token 美元 人民币" },
  { id: "side-chat", label: "侧边对话", group: CHAT, icon: MessagesSquare,
    subtitle: "在右侧临时提问，保留主对话里的工作进度。", keywords: "小窗 旁聊 侧聊 侧栏 快捷键" },
  { id: "smart-rewind", label: "撤销与回退", group: TASKS, icon: RotateCcw,
    subtitle: "选择返回之前的消息时，如何处理代码改动和未发送的内容。", keywords: "还原 恢复 回滚 检查点 快照 草稿" },
  { id: "task-recovery", label: "任务恢复", group: TASKS, icon: History,
    subtitle: "选择千机意外关闭后，哪些任务可以自动继续。", keywords: "重启 自动恢复 接着干 断点续跑 中断任务 恢复任务" },
  { id: "goal-tracker", label: "目标追踪", group: TASKS, icon: Target,
    subtitle: "为需要多轮推进的目标设置停止条件。", keywords: "自动续跑 继续" },
  { id: "code-review", label: "代码审查", group: DEV, icon: GitCompare,
    subtitle: "设置每次审查读取的改动量和反馈重点。", keywords: "review 审核" },
  { id: "web-preview", label: "网页预览", group: DEV, icon: MousePointer2,
    subtitle: "设置工作台预览网页时的常用地址。", keywords: "Web 本地服务 localhost 预览网址 打开网页" },
  { id: "diagram-viewer", label: "图表显示", group: DEV, icon: Workflow,
    subtitle: "选择哪些图表代码可以直接在回复中显示为图片。", keywords: "流程图 时序图 渲染" },
  { id: "observability", label: "运行诊断", group: DEV, icon: Activity,
    subtitle: "查看运行情况时，控制状态栏提示和日志刷新方式。", keywords: "可观测 故障 健康" },
];

const prefix = "plugin:feature:";
export const features = [...core, ...bundled];

export function featurePageId(plugin: Pick<PluginInfo, "id" | "tier">): string {
  if (plugin.tier === "builtin") {
    if (plugin.id === "mcp") return "mcp";
    if (plugin.id === "prompt-context") return "skills";
  }
  return prefix + plugin.tier + ":" + plugin.id;
}

export function isFeaturePage(page: string): boolean {
  return page === "mcp" || page === "skills" || page.startsWith(prefix);
}

export function isCoreFeature(plugin: PluginInfo): boolean {
  return plugin.tier === "builtin" && core.some(item => item.id === plugin.id);
}

export function forBotOnly(plugin: PluginInfo): boolean {
  return !!plugin.targets?.includes("bot") && !plugin.targets.includes("agent");
}

export function describeFeature(plugin: PluginInfo): Feature | undefined {
  if (isCoreFeature(plugin)) return core.find(item => item.id === plugin.id);
  if (plugin.status === "untrusted" || (!plugin.configSchema && plugin.tier === "builtin")) return undefined;
  if (forBotOnly(plugin)) {
    // The Bot has its own plugin store and does not share the Agent's project-specific overrides.
    if (plugin.tier !== "user") return undefined;
    return { id: plugin.id, label: plugin.name || plugin.id, group: "分身", icon: Boxes,
      subtitle: "仅供分身使用。" + (plugin.description ?? "") };
  }
  const known = plugin.tier === "builtin" && bundled.find(item => item.id === plugin.id);
  return known || {
    id: plugin.id, label: plugin.name || plugin.id,
    subtitle: plugin.tier === "workspace" ? "这些设置只用于当前项目。" : plugin.description ?? "",
    icon: Boxes, group: EXTENSIONS,
  };
}

/** Index field names and public help text, never current values, defaults or personal paths. */
export interface SettingField {
  readonly key: string;
  readonly label: string;
  readonly description: string;
}

// These controls are rendered by hand, so they have no manifest schema to index.
// Keep only static labels and synonyms here, never runtime settings or saved server names.
const handWritten: Record<string, readonly [key: string, label: string, terms: string][]> = {
  browser: [
    ["browserHeadless", "在后台操作网页", "无头 浏览器窗口 显示浏览器 headless"],
    ["browserConfirmActions", "网页点击与表单提交前确认", "点击前确认 提交前确认"],
    ["browserProfileMode", "网站登录状态", "浏览器登录 登录态 Cookie"],
    ["rememberLogin", "保留登录", "保持登录 记住登录"],
    ["temporaryLogin", "临时会话", "不保存登录"],
    ["browserExecutable", "浏览器程序位置", "浏览器路径 默认浏览器 可执行文件 Chrome Edge"],
  ],
  computer: [
    ["computerAllowPhysicalInput", "允许使用本机鼠标和键盘", "键鼠 屏幕控制"],
    ["computerConfirmActions", "开始控制会话前确认", "控制前确认"],
  ],
  memory: [
    ["memoryEnabled", "全局记忆", "个人偏好 个人记忆 记住我"],
    ["projectMemoryEnabled", "项目记忆", "项目约定"],
  ],
  sandbox: [
    ["blockWriteOutsideWorkspace", "拦截工作区目录外的文件写入", "写保护 写入范围 文件权限"],
    ["alwaysConfirmShell", "终端命令执行前请求确认", "执行前确认 命令确认"],
    ["shellAllowPrefixes", "允许直接运行的命令前缀", "命令白名单 免确认 白名单 允许列表"],
  ],
  "prompt-context": [["skill-search", "搜索技能", "技能库 查找技能 查找命令"]],
  mcp: [
    ["mcpConfirmTools", "调用 MCP 工具前确认", "工具确认"],
    ["transport-stdio", "本地程序", "本地服务 启动命令 环境变量 stdio"],
    ["transport-http", "远程地址", "远程服务 服务地址 请求头 HTTP"],
  ],
  subagents: [["subagentMaxConcurrency", "同时工作的子智能体", "并发数 并行数量 同时运行 助手数量"]],
  hooks: [
    ["hooksEnabled", "自动运行脚本", "暂停脚本"],
    ["hooksInheritEnvironment", "允许脚本读取系统环境变量", "脚本环境变量"],
    ["hookEvent", "触发时机", "触发事件"],
    ["hookCommand", "执行命令", "脚本命令"],
    ["hookTimeout", "最长运行时间（秒）", "超时 脚本超时"],
  ],
};

// Only index public field metadata. Never index a saved setting, account name or key.
const fieldTerms: Record<string, Record<string, string>> = {
  permission: { enableAlwaysAllow: "自动允许 总是允许 永久授权", enableSessionGrants: "临时允许 会话授权" },
  "message-actions": { enablePermalink: "复制链接 消息链接 复制位置", enableQuoteReply: "引用回复 追问" },
  "quick-prompts": { customLabel: "按钮名称 首页按钮", customPrompt: "常用提示词 提示词模板" },
  "task-recovery": { autoResumeReadOnly: "自动恢复 自动继续 重启后继续" },
  "side-chat": { enableShortcut: "侧聊快捷键 旁聊快捷键" },
  "web-preview": { defaultPreviewUrl: "预览网址 默认网址" },
  observability: { autoRefreshMs: "自动刷新 日志刷新 每几秒", defaultTailLines: "日志行数" },
  "smart-rewind": { defaultMode: "回滚 回退范围", protectDraft: "保留草稿" },
};

export function featureSearch(plugin: PluginInfo, feature: Feature) {
  const props = plugin.configSchema?.properties;
  const words = [plugin.id, plugin.name, feature.keywords];
  const fields: SettingField[] = [];
  if (isCoreFeature(plugin)) {
    for (const [key, label, description] of handWritten[plugin.id] ?? []) {
      fields.push({ key, label, description });
      words.push(key, label, description);
    }
  }
  if (props && typeof props === "object" && !Array.isArray(props)) {
    for (const [key, raw] of Object.entries(props)) {
      if (!raw || typeof raw !== "object") continue;
      const prop = raw as Record<string, unknown>;
      const label = typeof prop.title === "string" && prop.title.trim() ? prop.title.trim() : key;
      const aliases = plugin.tier === "builtin" ? fieldTerms[plugin.id]?.[key] : undefined;
      const description = [typeof prop.description === "string" ? prop.description : "", aliases].filter(Boolean).join(" ");
      fields.push({ key, label, description });
      words.push(key, label, description);
    }
  }
  if (plugin.id === "permission" && plugin.tier === "builtin" && plugin.enabled) {
    const grants = { key: "permission-grants", label: "已保存的授权",
      description: "历史授权 授权记录 撤销授权 收回授权 收回权限 删除授权 取消授权 查看授权 临时授权 长期授权 已授权 允许记录" };
    fields.push(grants);
    words.push(grants.label, grants.description);
  }
  return { keywords: words.join(" "), fields };
}
