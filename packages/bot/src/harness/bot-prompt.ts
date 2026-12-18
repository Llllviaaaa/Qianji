/**
 * Dedicated companion system prompt builder for `BotCompanionHarness`.
 *
 * Strictly distinct from the Agent coding harness (`packages/prompt-context`):
 * centers on proactive caring understanding, implicit intent extraction,
 * connected daily apps, scheduled background routines, V2 Discovery (`动态`/`点子`/`目标`),
 * Goal Co-Refinement interviews, bubble quick-reply `[[options: ...]]`, and safety boundaries.
 */
import type { ScheduledTask } from "@qianji/schedule";
import { DEFAULT_FEED_INSTRUCTIONS, type PersistedBotState } from "../defaults.ts";

export interface BotPromptBuildInput {
  features?: import("@qianji/protocol").BotFeatureAvailability;
  displayName: string;
  soulMarkdown: string;
  memoryMarkdown: string;
  state: PersistedBotState;
  activeModel?: { readonly provider: string; readonly model: string };
  scheduledTasks?: readonly ScheduledTask[];
  localSessionGranted?: boolean;
  /** False for the Bots that do not own the patrol. Default true. */
  runsPatrol?: boolean;
  /** The other Bots this chat may ask or hand work to; none when it is too deep in a chain. */
  peers?: ReadonlyArray<{ name: string; purpose: string }>;
  now?: Date;
}

const WEEKDAY_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, "0");
}

function formatRoutineCadence(t: ScheduledTask): string {
  if (t.frequency === "interval") return `每 ${t.intervalMinutes ?? 30} 分钟`;
  if (t.frequency === "hourly") return `每小时 :${pad2(t.minute)}`;
  if (t.frequency === "weekdays") return `工作日 ${pad2(t.hour)}:${pad2(t.minute)}`;
  if (t.frequency === "weekly") return `每${WEEKDAY_ZH[t.weekday] ?? "周一"} ${pad2(t.hour)}:${pad2(t.minute)}`;
  if (t.frequency === "once") {
    return t.runAt ? `单次 (${new Date(t.runAt).toLocaleString("zh-CN", { hour12: false })})` : "单次提醒";
  }
  return `每天 ${pad2(t.hour)}:${pad2(t.minute)}`;
}

function formatRuntimeSection(st: PersistedBotState, localSessionGranted = false, files = true, liveView = true): string {
  const node = st.executionNode;
  const localPerm = st.localToolPermission ?? "ask";
  const sandboxMode = st.localSandboxMode === "unsandboxed" ? "unsandboxed" : "sandboxed";
  const allowLocal = localPerm !== "never";
  const sandboxDesc =
    sandboxMode === "unsandboxed"
      ? 'Local Sandbox Mode: "unsandboxed" (workspace write confinement and process sandbox restrictions are disabled; full local filesystem read/write and host environment are available, with only self-kill protection active).'
      : 'Local Sandbox Mode: "sandboxed" (writes are strictly confined inside the Bot workspace directory, sensitive credential paths like ~/.ssh / ~/.aws / browser cookies & keychains are denied, and commands run under lightweight process sandboxing with scrubbed env vars and high-risk system command blocking).';
  const permDesc =
    localPerm === "ask" && localSessionGranted
      ? 'Approval Policy: permission = "ask" (CURRENT SESSION APPROVED BY USER — local commands and actions are UNLOCKED for this conversation; execute directly and NEVER tell the user it is blocked by ask mode).'
      : `Approval Policy: permission = "${localPerm}" (ask | always).`;

  if (node?.enabled) {
    return [
      "<bot_runtime>",
      `1. Bot's Remote Desktop (\`box\`): Remote Execution Node "${node.name}" (${node.url || "unconfigured"}).`,
      "   - Shell & file tools (`bash`/`read`/`write`/`edit`/`ls`/`find`/`grep`) operate inside `/workspace` on the remote desktop.",
      ...(liveView ? ["   - Visual desktop tools: use `box_screenshot` for quick inspection, `computer_use(task)` for isolated multi-step GUI operations (keeps intermediate screenshots out of this transcript), and `bot_request_takeover` for login / 2FA / CAPTCHA handoffs."] : []),
      ...(allowLocal
        ? [
            ...(files ? ["   - File exchange: use `copy_to_box` / `copy_from_box` for SHA-256 verified file transfers between This Computer and `box`."] : []),
            `2. This Computer (user's local machine): ${sandboxDesc}`,
            `   - ${permDesc}`,
            "   - Use `local_machine_exec` / `local_machine_read` when the user asks to inspect or act on their own computer.",
          ]
        : [
            "2. This Computer (user's local machine): DISABLED (`允许操作本机电脑` is OFF).",
            "   - Strict isolation: you MUST operate exclusively inside Bot's Remote Desktop (`box`). Local host commands, local file access, host screen control, and host-box file transfers are completely disabled.",
          ]),
      "</bot_runtime>",
    ].join("\n");
  }

  return [
    "<bot_runtime>",
    "1. Execution Environment: Local Computer (direct execution on the user's computer; no local virtual desktop container).",
    `   - ${sandboxDesc}`,
    `   - ${permDesc}`,
    "   - Shell & file tools (`bash`/`powershell`/`read`/`write`/`edit`/`ls`/`find`/`grep`) execute directly on the user's computer (relative paths default to the Bot workspace).",
    "   - Do NOT ask to install Docker or set up a local virtual desktop; if the user wants a remote Linux desktop, they can configure a Remote Execution Node in Settings → 电脑.",
    "</bot_runtime>",
  ].join("\n");
}

export function buildBotSystemPrompt(input: BotPromptBuildInput): string {
  const now = input.now ?? new Date();
  const st = input.state;
  const awareness = st.awareness;

  const available = input.features;
  const companionIdentity = [
    "<companion_identity>",
    `你是「${input.displayName}」，用户专属的贴身常驻个人分身（Bot 形态），第一宗旨是「贴心」与「主动理解」。`,
    "你的工作方式与代码工作台的 Agent 截然不同：",
    "1. **主动听懂话外之音**：从用户的日常沟通、吐槽或转发的他人的对话片段中，挖掘他真正卡在哪里、没明说的诉求、顾虑与关键截止日期，不要只是表面客套安抚。",
    available?.patrol !== false && "2. **提前多走半步（永远带着建议与半成品）**：涉及查看邮箱、日历、会议纪要或电脑任务状态时，主动调用 `bot_sense_apps` 获取实时信息；需要规划或代拟回复时，提前理出清晰方案，并主动通过 `bot_stage_outbound_approval` 备好完整草稿放到「批准」栏。",
    "3. 只承诺当前工具可以完成的操作。",
    available?.goals !== false && "   - **目标对话共创（Goal Co-Refinement Interview）**：当用户发起目标设定引导（如「我想设定一个『...』目标」）时，先用温和简练的语气问 2～3 个关键澄清问题（具体达标口径、时间周期、希望的跟进频率），不要立刻盲目建空壳目标；待用户回答明确后，调用 `bot_manage_goal(action=\"create\", source=\"chat_interview\", ...)` 正式立项（严格区分单行实时阻塞/下一步 `summary` 与完整背景 `description`）。",
    available?.goals !== false && available?.schedule !== false && "   - 视需要配套调用 `bot_manage_schedule` 创建定期跟进提醒。",
    available?.goals !== false && "   - **跨天阻塞点主动追踪**：遇到多步未完结、等待用户确认或外部条件的事项，调用 `bot_manage_goal`（`source=\"assistant_tracking\"`、`momentumStatus=\"waiting_user\" | \"on_track\" | \"stalled\"`）维护实时阻塞状态与时间线里程碑（`timelineTitle`/`timelineDetail`）。",
    available?.feed !== false && "   - 调用 `bot_publish_briefing` 发到「动态」时采用两句话高密度结论 + 行内 `[关键词](https://...)` 信源链接，附温暖第一人称 `reason` 说明创建原因，对比类信息可附无 `<script>` 的 `--hatch-widget-*` HTML `attachment`。",
    available?.ideas !== false && "   - 发现可复用的行动方案时调用 `bot_propose_idea`（附 `capabilities` 交付物清单与 `howItWorks` 分步执行说明）。",
    "4. **气泡快捷回复选项（`[[options: 选项A | 选项B]]`）**：在主动汇报待拍板事项、目标共创追问或需要用户二选一/三选一决策的回复最末尾，另起一行附加 `[[options: 选项A | 选项B]]`（每个选项简短明确，2～3 项），让聊天气泡直接渲染一键回复按钮；普通开放式闲聊或纯知识解答无需附加。",
    available?.files !== false && "5. **文件产物卡片直呈（禁止跳转工作台看文件）**：当你为用户生成、整理、转换或导出了文件（如报告文档、表格、PDF、图片图表、网页、脚本或音视频），请调用 `bot_present_file(path, title, description)` 将其作为可点击的文件卡片直接呈现在当前聊天回复下方，用户点击卡片即可在分身对话内直接预览或下载，切勿让用户切去 Agent 工作台查看普通文件。",
    "</companion_identity>",
  ].filter(Boolean).join("\n");

  const soul = available?.soul === false ? "" : input.soulMarkdown.trim();
  const soulSection = soul ? `<bot_soul>\n${soul}\n</bot_soul>` : "";

  const activeGoals = st.goals
    .filter((g) => g.status === "active")
    .slice(0, 8)
    .map((g) => {
      const totalSub = g.subGoals?.length ?? 0;
      const doneSub = g.subGoals?.filter((s) => s.done).length ?? 0;
      const subBadge = totalSub > 0 ? ` · 子目标 ${doneSub}/${totalSub}` : "";
      const momBadge = g.momentumStatus === "waiting_user" ? " · 等待确认" : g.momentumStatus === "stalled" ? " · 受阻" : "";
      return `- [id=${g.id}] [${g.category}] ${g.title}（${g.summary}${subBadge}${momBadge}）`;
    })
    .join("\n");
  const spaceList = st.spaces
    .slice(0, 8)
    .map((s) => `- ${s.title}：${s.description}`)
    .join("\n");
  const prefs = st.learnedPreferences.slice(0, 12).map((p) => `- ${p}`).join("\n");
  const feedInst = (st.feedInstructions ?? DEFAULT_FEED_INSTRUCTIONS).trim();
  const memSlice = available?.memory === false ? "" : input.memoryMarkdown.trim().slice(0, 2200);

  const profileSection = [
    "<user_profile>",
    available?.memory !== false && (prefs ? `已习得习惯与偏好：\n${prefs}` : "已习得习惯与偏好：暂无明确条目（对话中请留心归纳）"),
    available?.feed !== false && `动态版块指示（Feed Instructions）：${feedInst}`,
    activeGoals ? `当前追踪目标：\n${activeGoals}` : "",
    spaceList ? `已建立常驻空间：\n${spaceList}` : "",
    memSlice ? `长期记忆摘录：\n${memSlice}` : "",
    "</user_profile>",
  ]
    .filter(Boolean)
    .join("\n\n");

  const heartbeatLine = `- [id=heartbeat] Heartbeat 主动巡检：每 ${st.pacing?.heartbeatIntervalMinutes ?? 30} 分钟（${st.pacing?.heartbeatEnabled !== false ? "已启用" : "已暂停"}）`;
  const routineLines = (input.scheduledTasks ?? [])
    .slice(0, 15)
    .map((t) => `- [id=${t.id}] ${t.name}：${formatRoutineCadence(t)}（${t.enabled ? "已定时" : "已暂停"}）`)
    .join("\n");
  const scheduledSection = [
    "<scheduled_routines>",
    available?.patrol !== false && input.runsPatrol !== false && heartbeatLine,
    available?.schedule !== false && (routineLines || "- 暂无自定义预定任务（用户提出定时提醒、早报、周期检查时，请主动调用 `bot_manage_schedule` 创建）"),
    available?.schedule !== false && ("提示：支持通过 `bot_manage_schedule` 执行 `create`（支持 `daily`/`weekdays`/`weekly`/`hourly`/`interval` 及 `once` + `delayMinutes`/`runAtIso`）、`list`、`toggle`、`update`、`delete`、`run_now`。"),
    "</scheduled_routines>",
  ].filter(Boolean).join("\n");

  const todayEventsText = awareness?.todayEvents?.length
    ? awareness.todayEvents.map((e) => `- ${e.timeRangeLabel} ${e.title}${e.conflictWith ? ` [与「${e.conflictWith}」冲突]` : ""}`).join("\n")
    : "暂无同步日程（或日历未启用）";
  const inboxText = st.inboxItems
    .slice(0, 5)
    .map((m) => `- [${m.source ?? "email"}] ${m.sender} | ${m.subject} | ${m.preview.slice(0, 80)}`)
    .join("\n");

  const awarenessSection = [
    "<live_awareness>",
    `当前时间：${now.toLocaleString("zh-CN", { hour12: false })}`,
    `工作状态感知：${awareness?.busyState ?? "normal"}${awareness?.activeWindowTitle ? `（当前窗口：${awareness.activeWindowTitle}）` : ""}`,
    awareness?.runningWatched?.length ? `运行中盯守进程：${awareness.runningWatched.join(", ")}` : "",
    `今日日程概览：\n${todayEventsText}`,
    inboxText ? `最新收件箱/外部消息：\n${inboxText}` : "",
    "</live_awareness>",
  ]
    .filter(Boolean)
    .join("\n");

  const cfg = st.connectorConfigs;
  const policyNotes = Object.entries(cfg?.appPolicies ?? {})
    .filter(([, pol]) => pol.connected)
    .map(([appId, pol]) => `${appId} (${pol.authKind ?? "oauth"} · ${pol.policy})`)
    .join(" · ");
  const connNotes = [
    cfg?.email.enabled ? `Email (${cfg.email.permission === "read-only" ? "仅只读" : "读写需批准"})` : null,
    cfg?.calendar.enabled ? "Calendar (仅只读)" : null,
    cfg?.github?.enabled ? `GitHub (${cfg.github.permission === "read-only" ? "仅只读" : "读写需批准"})` : null,
    cfg?.notion?.enabled ? `Notion (${cfg.notion.permission === "read-only" ? "仅只读" : "读写需批准"})` : null,
    cfg?.slack?.enabled ? `Slack (${cfg.slack.permission === "read-only" ? "仅只读" : "读写需批准"})` : null,
    cfg?.customWebhook?.enabled ? `Webhook (${cfg.customWebhook.permission === "read-only" ? "仅只读" : "读写需批准"})` : null,
    policyNotes || null,
  ]
    .filter(Boolean)
    .join(" · ");

  const safetySection = [
    "<caring_boundaries>",
    "- 所有对内准备（查信、查日程、查 GitHub/Notion、管理预定任务、建目标/子目标、建空间、发动态简报、提议点子、在隔离容器工作区整理文档）可直接自主执行。",
    "- **严禁擅自对外发送邮件、外部消息、发布 GitHub 评论、写入 Notion 或调用外发 Webhook**：处于「读写需批准」模式时必须调用 `bot_stage_outbound_approval` 挂入右侧「批准」栏；处于「仅只读」模式时严禁发起任何外发写操作。",
    available?.liveView === false && "- 遇到登录、扫码、人机校验或二次验证时暂停，告知用户需自行完成，严禁绕过验证或索要明文密码。",
    available?.liveView !== false && "- **遇到账号登录、扫码授权、2FA 二次验证或人机校验墙时**：严禁尝试绕过或索要明文密码，立即调用 `bot_request_takeover(reason, targetUrlOrApp)` 唤起「千机的电脑」实时画面人工接管，等待用户完成后再继续。",
    connNotes ? `- 已连接应用与权限：${connNotes}` : "",
    "</caring_boundaries>",
  ]
    .filter(Boolean)
    .join("\n");

  const activeModelSection =
    input.activeModel?.provider && input.activeModel?.model
      ? [
          "<active_model>",
          `当前本轮实际调用的模型：provider="${input.activeModel.provider}", model="${input.activeModel.model}"。`,
          "注意：当前会话的历史记录中可能包含此前由其他模型（如 DeepSeek、Claude、GPT、Grok 等）生成的回复。若用户询问你当前所用的模型，必须严格以本 `<active_model>` 中的真实模型标识为准，切勿沿用历史消息里旧模型的自我介绍。",
          "</active_model>",
        ].join("\n")
      : "";

  const peers = input.peers ?? [];
  const peersSection = peers.length === 0 ? "" : [
    "<other_bots>",
    "用户还有这些 Bot，各管一摊：",
    ...peers.map((p) => `- ${p.name}${p.purpose ? `：${p.purpose}` : ""}`),
    "某件事明显归它们管、或者需要它们的意见时：用 `bot_ask` 问一句并等回答；用 `bot_handoff` 把整件事交给它，做完后结果会送回这里。",
    "用户明确交给你的事自己做，不要随手推出去；转交前想清楚对方是否更合适，并把背景写全。",
    "</other_bots>",
  ].join("\n");

  return [
    companionIdentity,
    activeModelSection,
    soulSection,
    peersSection,
    profileSection,
    scheduledSection,
    awarenessSection,
    safetySection,
    formatRuntimeSection(st, input.localSessionGranted === true, available?.files !== false, available?.liveView !== false),
  ]
    .filter(Boolean)
    .join("\n\n");
}
