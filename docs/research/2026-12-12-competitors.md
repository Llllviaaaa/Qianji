# 千机 0.4.2 与五款编程助手的差距

> 下文记录改动前的复现情况。后续实现、用法和限制见[第一轮功能与插件拆分](2026-12-12-implementation.md)、[第二轮开发记录](2026-12-12-wave2.md)、[第三轮连接器](2026-12-12-wave3.md)、[第四轮独立插件与对话导出](2026-12-12-wave4.md)和[第五轮截图验收与工作流模板](2026-12-12-wave5.md)。

**最该先修的是代码审查。** 在千机里选“已暂存”，AI 收到的指令却是“审查全部”。另一个入口 `/review` 要求检查所有未提交的改动，默认工具却只返回未暂存的已跟踪文件正文。

下一步让用户在任务中断后知道哪些步骤已成功，并能安全继续。再让同一段对话从某一轮开始，复制到独立工作区试另一种方案。千机已经有对话记录、回退、蜂群和独立工作树，值得先把这些能力连起来。

[查看插件化审计](2026-12-12-plugins.md) · [查阅 83 条开关记录及前端槽位](2026-12-12-inventory.md)

## 对照范围

2026-12-12 查阅官方发布记录、文档与上游源码，对照 PI-Desktop `develop` 的 `b3c65829` 和当时工作区内的 5 处既有文件改动。OMP 按 [Oh My Pi](../../packages/tool-fs/src/hashline.ts#L2) 理解。千机范围包括默认代码、随包插件、离线目录与[官方市场索引](https://github.com/Llllviaaaa/Qianji-Plugins/blob/main/index.json)的功能描述。未枚举私人插件、用户脚本或任意第三方 MCP。

“部分具备”表示已经能做其中一些步骤。“未见”表示没在上述范围找到可直接使用的对应流程。能通过提示词、Shell 或另装工具手动拼出来，仍然可能有产品体验差距。竞品依据公开能力，未用同一任务实测模型效果、速度或费用。表中标日期的是近期发布记录，其余是目前可借鉴的功能。

## 五家分别值得借什么

| 竞品 | 最值得引入的用户动作 | 千机能直接复用的部分 |
|---|---|---|
| Claude Code | “盯着这个合并请求，检查失败时告诉我原因” | Bot 巡检、GitHub 连接、审查和任务交接 |
| Codex | “只审我选的改动，告诉我还有哪些没看” | 变更筛选、逐块操作、行批注 |
| Cursor | “点一下这个按钮，改完在同一页面给我看” | 网页预览、浏览器操作、截图 |
| OMP | “改这个函数的名字，所有引用一起更新” | 文件校验、修改预览、写后诊断 |
| Antigravity | “从这轮开始试另一个方案，别动手上的代码” | 会话分叉、Git 工作树、分屏工作台 |

下文的 PR 指合并请求，CI 指提交后自动运行的构建与测试，Worktree 指同一个 Git 仓库的独立工作目录。

### Claude Code · 跟进代码提交与长期任务

| 公开能力 | 千机目前做到哪里 | 千机可以补什么 |
|---|---|---|
| [本地 /ship 和 /steward](https://code.claude.com/docs/en/ship-command) 从 2.1.330 起可在终端创建或跟进 PR，处理失败检查、冲突和审查意见。组织级 [Claude Ship](https://code.claude.com/docs/en/claude-ship) 另有套餐条件，Steward 和 Approvals 是公开测试功能 | 部分具备。[提交与推送](../../src/components/CommitDialog.tsx#L73)、[本地审查](../../plugins/code-review/host.ts#L42)和 [Bot 读写 Issue/PR 评论](../../packages/bot/src/connectors/github-tools.ts#L74)各自存在 | 把一次 PR 串成同一任务。先只读检查结果和新增评论，生成本地修复草稿，推送由用户确认 |
| [深度审查](https://code.claude.com/docs/en/ultrareview)在云端让多个代理并行找问题，再验证发现，处于研究预览 | 已有 [reviewer 角色和独立模型](../../packages/subagents/src/child-session.ts#L23)、工作树与审查批注。未见默认的独立复核、去重与复测 | 给高风险改动增加第二名只读审查者。没有证据的发现标为待确认 |
| [动态工作流](https://code.claude.com/docs/en/workflows)将批量任务写成可重跑的脚本 | 已有 [Swarm 看板、分工、暂停、合入](../../packages/swarm/src/tools.ts#L55)，可执行多代理协作 | 把“按包查问题、合并重复项、单独复验”存成参数化步骤，支持只重试失败项 |
| [12 月 9 日 2.1.341](https://code.claude.com/docs/en/changelog)为网页版加入云会话重启后恢复子代理。[Remote Control](https://code.claude.com/docs/en/remote-control)能从手机或浏览器继续本机任务 | [蜂群重启后保留记录](../../packages/swarm/src/persistence.ts#L102)，工作成员转为停止状态。[远程执行节点](../EXECUTION_NODE.md)用于在另一台机器执行操作 | 优先补本机恢复。手机接管本机会话是另一个产品方向，需单独决定连接与身份方案 |

### Codex · 让审查、工作树和验收连在一起

| 公开能力 | 千机目前做到哪里 | 千机可以补什么 |
|---|---|---|
| [12 月 9 日 CLI 0.175.0](https://developers.openai.com/codex/changelog/) 的 `/diff` 覆盖整个工作树的已暂存、未暂存、未跟踪改动 | [审查界面](../../src/components/workbench/ReviewDiffTab.tsx#L143)有筛选和逐块操作，AI 请求与默认审查工具各有范围偏差，见下方复现 | 把筛选、实际送审内容和结果版本绑定，显式列出未审文件 |
| [Code Review](https://learn.chatgpt.com/docs/code-review)有跨仓库 PR 收件箱、检查、评论、按版本标记已读和关联 PR。GitHub 已正式提供，GitLab 支持为预览。[12 月 10 日桌面版](https://developers.openai.com/codex/changelog/)还可回看最近 PR | 已有本地 [Git 行批注](../../src/components/workbench/DiffInlineComments.tsx#L143)与 Bot 的仓库动态，未见聚合的远端审查工作台 | 先做“等我审的”和“我提交的”，显示检查状态、未解决讨论和上次审查后的变化 |
| [Worktree Handoff](https://learn.chatgpt.com/docs/environments/git-worktrees)在本地目录和独立工作树间交接对话。[本地环境](https://learn.chatgpt.com/docs/environments/local-environment)可按平台配置初始化脚本与常用动作 | [新任务可以建工作树](../../src/builtin-plugins/core-home/CoreHomePlugin.tsx#L205)，[会话分叉](../../packages/session/src/service.ts#L457)沿用原目录，未见已有任务的成套交接 | 先做保留原任务的独立副本。再加按项目配置的安装、启动、测试动作和失败后继续 |
| [Capture 插件](https://learn.chatgpt.com/docs/code-review)可生成变更演示视频或截图，用户先看再决定是否分享 | [浏览器工具](../../packages/browser/src/index.ts#L149)会截图，预览能展示，未见结构化的变更演示草稿 | 每次把验收步骤、前后截图、失败证据和对应提交一起保存。默认仅放本地 |

### Cursor · 少解释意图，直接指给 Agent 看

| 公开能力 | 千机目前做到哪里 | 千机可以补什么 |
|---|---|---|
| [Design Mode](https://cursor.com/changelog/3-0)支持点页面元素或框选区域发给 Agent | [预览反馈](../../src/components/workbench/BrowserPreviewTab.tsx#L164)主要拼接 URL、视口和文字。Agent 另有 DOM 检查工具 | 框选问题区，附截图、视口和可获得的元素信息。改完重开同一页面对比 |
| [Tab](https://cursor.com/en-US/tab)预测多行编辑和跨文件下一步。[Debug Mode](https://cursor.com/changelog/2-2)用运行日志定位问题 | [CodeMirror](../../src/components/workbench/CodeMirrorSurface.tsx#L264)支持编辑、高亮、保存和搜索，已有终端与日志。未见预测编辑或针对被调试项目的专门复现流程 | 先做报错到源码、复现和验证。待编辑器有公开扩展接口、低延迟模型可用，再试预测编辑 |
| [多方案评判](https://cursor.com/changelog/2-2)在并行任务完成后解释选择理由 | 千机有 verifier 角色、独立工作树和手动合入。未见同题多解共用测试并推荐的入口 | 提供“再试一个方案”。先比较测试、改动和成本，两个都失败时允许不选 |
| [8 月的云端订阅](https://cursor.com/changelog/08-19-26)能响应 PR 动态和 CI。[10 月 Agent SDK](https://cursor.com/changelog/agent-sdk)可回放 PR 事件并断言工具调用 | [本地调度器](../../packages/schedule/src/core.ts#L40)支持定时、手动。[Bot 能巡检 GitHub](../../packages/bot/src/harness/bot-proactive-pulse.ts#L330)。[插件预检](../../packages/host/src/plugin-verify.ts)覆盖清单、导入和编译等 | 加入事件去重、任务续接和插件行为测试，先从脱敏的 PR 样本开始 |
| [12 月 7 日多人协作](https://cursor.com/changelog/multiplayer-slack)可在团队线程中共同指导 Agent，并按个人身份处理授权。[11 月语音通话](https://cursor.com/changelog/voice-chat)支持边执行边交流 | [Bot 的即时消息连接](../../packages/bot/src/connectors/meetings-and-im.ts)和多代理协作已有。未见多人身份接管或实时语音会话 | 先做本地任务摘要、待批准事项和可导出的交接记录。语音与多人身份后置 |

### OMP · 从改文本到理解代码结构

| 公开能力 | 千机目前做到哪里 | 千机可以补什么 |
|---|---|---|
| [v19.4.11 代码工具](https://github.com/can1357/oh-my-pi/blob/v19.4.11/README.md)提供语言服务 LSP、查引用、重命名、结构化搜索与修改预览 | 已有 [Hashline 行校验](../../packages/tool-fs/src/hashline.ts)和[写后 JSON、tsc 诊断](../../packages/tool-fs/src/diagnostics.ts#L223)。未见语义重构服务 | 从 TS/JS 查定义、引用和重命名做起，先展示跨文件差异，确认后再改 |
| [DAP 调试和独立 Advisor](https://github.com/can1357/oh-my-pi/blob/v19.4.11/README.md)能查看断点、调用栈和变量，另一个模型可随执行提供意见 | 已有命令执行、独立审查角色、[工具守卫](../../packages/tool-guards/src/index.ts)，未见调试协议或持续独立审阅 | 调试先支持一种运行环境。审阅只在改公共接口、删文件或宣布完成等关键时点触发，控制成本 |
| [12 月 9 日 v19.4.10](https://github.com/can1357/oh-my-pi/releases/tag/v19.4.10)能离线导入 Claude Code 记录。[12 月 10 日 v19.4.11](https://github.com/can1357/oh-my-pi/releases/tag/v19.4.11)增加 Antigravity CLI 导入和小模型步骤摘要 | 目前 [会话协议](../../packages/protocol/src/session-rpc-map.ts#L73)提供分叉、回退、导出等。[旧 Pi 导入决策](../adr/0015-pi-session-import.md)描述过迁移方案，当前未找到对应 RPC。已有[工具分组摘要](../../src/components/message/messageHelpers.ts#L94) | 先提供可预览、去重、脱敏的只读历史导入，不重放工具调用。步骤说明默认使用规则，必要时再调用小模型 |

### Google Antigravity · 让任务和结果可以回看

| 公开能力 | 千机目前做到哪里 | 千机可以补什么 |
|---|---|---|
| [12 月 8 日 v2.39 发布记录](https://antigravity.google/docs/changelog/)列出本地会话分叉。[Fork 文档](https://antigravity.google/docs/fork/)说明可从已完成回合分到新工作树，并排对照 | 当前 [fork](../../packages/host/src/sessions-rpc.ts#L335)复制聊天历史，工作树入口分散在新任务、子代理和蜂群 | 在任意已完成回合上选择“新工作树试一版”，明确聊天截止点和所用代码版本 |
| [11 月 24 日 v2.35.1](https://antigravity.google/docs/changelog/)自动继续被重启或更新打断的活动会话 | 千机[断线可补事件](../../src/lib/harnessSessionStream.ts#L119)，Host 已停止的回合标中断，[目标异常时暂停](../../plugins/goal-tracker/host.ts#L341) | 提供待恢复列表。只自动继续可确认安全的步骤，结果未知的写入先核对 |
| [截图批注](https://antigravity.google/docs/screenshots/)可在保存的图片上框选并批量反馈。[IDE 浏览器录像](https://antigravity.google/docs/ide/browser-recordings/)有机会生成 WebM，官方不保证每次生成 | 千机已有截图、Git 行批注、交互画布。未见跨图片的区域评论和可回放的验收记录 | 先做截图批注、步骤与复测，录像作为可选附件，不能作为唯一证据 |
| [MCP Apps](https://antigravity.google/docs/mcp-apps/)在 App v2.34+ 渲染工具提供的交互视图，非 UI 客户端回落到文本 | 已有 MCP 和自有 `render_ui`，但 [MCP 握手](../../packages/mcp/src/client-base.ts#L43)仍声明空客户端能力 | 先兼容单个只读卡片与文本回落。专用隔离视图承载外部内容，无权直接调用原生接口 |
| [动态工作流](https://antigravity.google/docs/dynamic-workflows/)串并行编排子任务。[12 月 11 日 v2.40](https://antigravity.google/docs/changelog/)升级插件会比较新增授权需求 | [子代理有结构化返回](../../packages/subagents/src/structured.ts)，[市场有来源校验和恢复逻辑](../../packages/host/src/plugin-market-install.ts#L78) | 工作流先做可重跑模板。升级前列出来源、版本、入口、模式和依赖变化，明确千机仍是[完全信任模型](../adr/0017-plugin-trust-model.md) |

## 已复现的审查问题

两条路径都叫 AI 审查，但各自决定要看什么。第一条会扩大目标，第二条可能漏掉正文。

| 验证 | 实际观察 | 影响 |
|---|---|---|
| 重放[筛选逻辑](../../src/components/workbench/ReviewDiffTab.tsx#L143)和[提示词函数](../../src/lib/codeReview.ts#L14)，仅用同步函数代替 useMemo | 全部、本会话、已暂存、未暂存四种输入均要求审查全部未提交变更，只有基线分支独立。[按钮最终使用此提示词](../../src/kernel/primitives/hostWorkbenchFactories.tsx#L209) | 想只检查即将提交的文件时，其他实验性改动也会被要求检查 |
| 在临时 Git 仓库提交两份文件，修改第一份后暂存，修改第二份但不暂存，再新建第三份。用 Bun 加载[真实随包插件](../../plugins/code-review/host.ts#L84)，捕获注册的 `code_review_diff` 并传空参数 | 状态列出 3 个文件，补丁正文只有第 2 个。`stagedOnly: true` 能读第 1 个。只传第 3 个的 `filePath`，返回“无文本差异” | `/review` 默认路径无法凭这次返回覆盖三个文件。模型若主动补读可弥补一部分，但工具未标出缺口 |
| 同一工具传不存在的 `base` | 同样返回“无文本差异”，没有传出 Git 失败 | 无法区分基准错误与真正的空差异 |

以上验证到请求和工具返回为止，没有推断每次真实模型最终会漏报。复核时要在独立的临时仓库操作，不能拿开发者正在修改的文件当样本。

## 建议排期与验收

排序依据是问题对结果的影响、能否复用现有代码，以及是否符合[本地优先的产品范围](../LOCAL_CAPABILITIES.md)。工作量是相对估计，小表示局限在现有功能，中表示跨两个以上模块，大表示新增持久化协调或语言运行时。没有用户频次与转化数据，优先级是工程建议。

| 顺序 | 交付内容与边界 | 工作量 | 可以直接验证的结果 |
|---|---|---|---|
| 1 | 修复审查范围。扩展 `code-review`，界面和命令共享同一审查目标，含基准、文件集、差异版本和未覆盖原因 | 中 | 五种筛选分别送审。覆盖同文件既暂存又未暂存、新文件、重命名、二进制、超大差异、错误基准和从子目录发起。发生变化后旧结果标过期 |
| 2 | 先交付只读的中断任务列表。Host 记录步骤、工作树和执行结果，`goal-tracker` 与蜂群显示恢复选择。再做可信步骤自动继续 | 中到大 | 分别终止界面和 Host。区分用户主动停止、只读操作、已确认完成和结果未知。重启两次不重复提交、不重复发消息，无法确认时停下复核 |
| 3 | 会话分叉到工作树。由会话服务接受目标目录，桌面复用创建接口，插件提供回合菜单、并排对照与清理 | 中 | 明示“聊天到第几轮、代码取当前 HEAD 及哪些未提交改动”。复制失败可退出，原目录、暂存区、未跟踪文件不变。无初始提交时解释限制，独立目录重新判断信任 |
| 4 | 用独立插件接入 TS/JS 语言服务，先查定义、引用，再支持重命名预览。保留现有写入审批与版本检查 | 大 | 别名和跨包引用能更新，同名无关变量不变。预览后被人改过的文件阻止提交，语言服务缺失有明确降级 |
| 5 | 扩展 `web-preview` 与浏览器工具，先做截图框选、前后对照和复验记录 | 中 | 同一路径在桌面和手机宽度各跑一次。页面变化后能识别旧截图，跨域取不到元素时仍能发区域截图。图片只在用户同意后外发 |
| 6 | Bot 的 GitHub 连接器先单独拆分，再接 PR 收件箱和失败检查。复用 [Bot 与工作台交接](../../src/kernel/services/navigationService.ts#L387)，把修复交给独立任务 | 中到大 | 同一事件重复到达只建一项，提交更新后旧结论失效。离线能重试，停止跟进后不再调度。首版只读，不自动评论、推送或合并 |
| 7 | 提供“审查、修改、验证”模板和可回放样本。复用蜂群与插件预检，独立验证者按同一标准评估方案 | 中 | 固定输入能断言工具、参数、结果和禁用状态。只重跑失败步骤，可设费用上限。评审失败或证据不足时不自动合入 |

**如果只能做一版**，交付第 1 项和第 2 项的只读列表。分叉功能可并行验证工作树复制与回滚。第 4、5 项分别面向经常改代码和调界面的用户，结合实际使用反馈决定先后。MCP Apps、会话导入与语音可做独立试验。自建云执行平台、团队账号体系、跨设备同步暂缓。

建议记录审查目标与实际文件集不一致次数、因中断重复执行外部动作次数、分叉污染原目录次数，以及网页反馈需要用户重复解释的轮次。前三项的回归样本目标均为零，最后一项先建立基线。保留本地测试记录即可。
