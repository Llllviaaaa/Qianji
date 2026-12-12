# 千机插件实测清单 · 2026-12-12

> 这是改动前的清单。可对照[第一轮复验](2026-12-12-plugin-switches.md)、[第二轮复验](2026-12-12-wave2-switches.md)和[第三轮复验](2026-12-12-wave3-switches.md)。

[竞品与优先级](2026-12-12-competitors.md) · [插件化结论与验证方法](2026-12-12-plugins.md)

基线为 `0.4.2` 的 `b3c65829` 加当时的工作区改动。表格按进程内的两套 Host 分列，同名不代表共享实例。本文可按插件 ID、命令、工具、RPC 方法或界面槽名全文搜索。

## Agent 的 51 条记录

每行只切换该项，记录工具、命令和 RPC 注册名的变化后恢复。`sandbox` 原本关闭，实测开启后恢复。受保护表示管理器拒绝关闭。横线表示总线没有撤下注册名，例如存储、协议、监听器和客户端插件仍可改变行为。依赖关系会让名称重复出现，不能逐行相加。

| 插件 ID | 主要职责 | 撤下的工具 | 撤下的命令 | 撤下的 RPC |
|---|---|---|---|---|
| `web-server` | 本地 HTTP 静态与升级网关 | 受保护 | — | — |
| `rpc-gateway` | JSON-RPC 通信网关 | 受保护 | — | — |
| `agent-loop` | Agent 主循环引擎 | 受保护 | — | — |
| `llm-openai-compat` | OpenAI Chat Completions 协议 | — | — | — |
| `llm-openai-responses` | OpenAI Responses 协议 | — | — | — |
| `llm-anthropic` | Anthropic Messages 协议 | — | — | — |
| `llm-gemini` | Google Gemini 协议 | — | — | — |
| `pricing` | 离线模型计费估算 | — | — | — |
| `session-jsonl` | JSONL 会话持久化 | — | — | — |
| `session-search-fts` | 异步全文检索索引 | — | — | — |
| `tool-fs` | 本地文件读写工具集 | diagnostics, edit, find, grep, ls, read, write | — | — |
| `tool-bash` | 本地命令执行工具 | bash, bg_process | — | sandbox.generateConfig |
| `checkpoints` | Git 代码快照回退 | — | — | checkpoint.diff, checkpoint.list, checkpoint.restore |
| `providers` | 模型服务商路由 | — | — | model.list, provider.list |
| `permissions` | 工具权限策略 | — | — | permission.get, permission.set |
| `prompt-context` | 上下文与技能管理 | — | init, skill:qianji-plugin-development, skill:swarm-coordinator, skill:swarm-monitor | skill.create, skill.delete, skill.list, skill.read, skill.save, skill.toggle |
| `plugin-dev-tools` | Agent 插件自省与开发工具 | find_plugin, plugin_manager, qianji_inspect | — | — |
| `tool-output` | 工具输出上限 | — | — | — |
| `tool-guards` | 工具调用保护 | — | — | — |
| `plan` | 任务计划追踪 | update_plan | plan | plan.get |
| `intelligent-ui` | Intelligent UI 交互式界面 | render_ui, update_ui | ui | intelligentUi.list |
| `memory` | 本地长期记忆 | desktop_memory | — | memory.delete, memory.export, memory.get, memory.set |
| `subagents` | 并行子代理 | close_agent, delegate_task, send_input, spawn_agent, wait_agent | — | — |
| `swarm` | 多智能体蜂群协同 | post_message, read_board, swarm, swarm_wait | swarm | swarm.board.post, swarm.board.read, swarm.config.get, swarm.config.update, swarm.create, swarm.get, swarm.list, swarm.member.control, swarm.run.control, swarm.tasks.mutate, swarm.worktree.diff |
| `mcp` | MCP 服务器桥接 | — | mcp-diagnose, mcp-prompts, mcp-read, mcp-resources, mcp-status | mcp.getPrompt, mcp.prompts, mcp.readResource, mcp.reconnect, mcp.resources, mcp.status |
| `computer` | 本机桌面控制 | computer_click, computer_inspect, computer_key, computer_move, computer_screenshot, computer_scroll, computer_sources, computer_start, computer_state, computer_stop, computer_type | — | — |
| `browser` | 内置自动化浏览器 | browser_click, browser_inspect, browser_navigate, browser_press, browser_screenshot, browser_scroll, browser_select, browser_tabs, browser_type, browser_upload, browser_wait | browser-diagnose | — |
| `hooks` | 生命周期命令钩子 | — | — | — |
| `sandbox`（反向测试） | Windows 轻量沙箱 | — | — | — |
| `schedule` | 本地定时任务 | — | — | schedule.cancel, schedule.delete, schedule.list, schedule.run, schedule.runs, schedule.save |
| `sessions-rpc` | 会话与用量 RPC 服务 | — | — | model.set, model.setEffort, session.abort, session.archive, session.compact, session.create, session.delete, session.export, session.followUp, session.fork, session.get, session.list, session.prompt, session.rename, session.rewind, session.search, session.steer, session.subscribe, session.unsubscribe, usage.summary |
| `commands-rpc` | 斜杠命令 RPC 服务 | — | clear, compact, doctor, find-plugin, mcp, skills | command.list, command.run |
| `ui-rpc` | 交互审批 RPC 服务 | — | — | ui.pending, ui.respond, ui.sandboxUrl |
| `diagnostics` | 宿主诊断与日志服务 | — | — | diagnostics.export, diagnostics.logs |
| `llm-rpc` | 直连模型补全 RPC 服务 | — | — | llm.complete |
| `provider-admin` | 模型服务商管理接口 | — | — | provider.check, provider.configs, provider.delete, provider.discover, provider.save |
| `config-rpc` | 配置热重载接口 | — | — | config.reload |
| `workbench` | 原生工作台联动 | sidebar_open | — | workbench.open, workbench.previewUrl |
| `swarm-rpc` | 多智能体蜂群 RPC 服务 | — | — | swarm.board.post, swarm.board.read, swarm.config.get, swarm.config.update, swarm.create, swarm.get, swarm.list, swarm.member.control, swarm.run.control, swarm.tasks.mutate, swarm.worktree.diff |
| `code-review` | AI 代码审查助手 | code_review_diff | review | codeReview.summary |
| `diagram-viewer` | Mermaid & PlantUML 图表渲染 | — | — | — |
| `goal-tracker` | 目标追踪器 | create_goal, get_goal, update_goal | goal | goalTracker.clear, goalTracker.complete, goalTracker.edit, goalTracker.get, goalTracker.pause, goalTracker.resume |
| `message-actions` | 消息快捷操作与分享 | — | — | — |
| `observability` | 系统可观测与诊断 | observability_inspect | logs | observability.ackIncidents, observability.exportDiagnostics, observability.overview, observability.queryLogs |
| `permission` | 智能权限审批与提权中心 | request_permission | permission, permissions | permissionPlugin.inspect, permissionPlugin.removeAlwaysRule, permissionPlugin.revokeSessionGrant |
| `question` | 结构化追问问卷 | question | question | question.history |
| `quick-prompts` | 首页快捷指令 | — | — | — |
| `session-usage` | 会话用量与上下文统计 | — | usage | sessionUsage.inspect |
| `side-chat` | 侧边分支对话 | — | — | — |
| `smart-rewind` | 智能检查点回退 | — | rewind | smartRewind.undoBranch |
| `web-preview` | Web 浏览器预览 | — | preview | webPreview.detectProject |

凭据可用时还可注册 `secret-store`，本次未实例化。

## Bot 的 32 条记录

| 插件 ID | 主要职责 | 撤下的工具 | 撤下的命令 | 撤下的 RPC |
|---|---|---|---|---|
| `web-server` | Bot 作用域 HTTP 网关 | 受保护 | — | — |
| `rpc-gateway` | Bot JSON-RPC 通信网关 | 受保护 | — | — |
| `bot-mode` | AI 分身引擎 | 受保护 | — | — |
| `llm-openai-compat` | OpenAI Chat Completions 协议 | — | — | — |
| `llm-openai-responses` | OpenAI Responses 协议 | — | — | — |
| `llm-anthropic` | Anthropic Messages 协议 | — | — | — |
| `llm-gemini` | Google Gemini 协议 | — | — | — |
| `pricing` | 离线模型计费估算 | — | — | — |
| `session-jsonl` | Bot JSONL 会话持久化 | — | — | — |
| `session-search-fts` | Bot 全文检索索引 | — | — | — |
| `tool-fs` | 本地文件读写工具集 | diagnostics, edit, find, grep, ls, read, write | — | — |
| `tool-bash` | 本地命令执行工具 | bash, bg_process | — | sandbox.generateConfig |
| `tool-output` | 工具输出上限 | — | — | — |
| `tool-guards` | 工具调用保护 | — | — | — |
| `sandbox`（反向测试） | Windows 轻量沙箱 | — | — | — |
| `providers` | 共享模型服务商路由 | — | — | model.list, provider.list |
| `prompt-context` | Bot 技能上下文 | — | init, skill:qianji-plugin-development, skill:swarm-coordinator, skill:swarm-monitor | skill.create, skill.delete, skill.list, skill.read, skill.save, skill.toggle |
| `intelligent-ui` | Intelligent UI 交互式界面 | render_ui, update_ui | ui | intelligentUi.list |
| `memory` | Bot 独立长期记忆 | desktop_memory | — | memory.delete, memory.export, memory.get, memory.set |
| `mcp` | Bot 独立 MCP 桥接 | — | mcp-diagnose, mcp-prompts, mcp-read, mcp-resources, mcp-status | mcp.getPrompt, mcp.prompts, mcp.readResource, mcp.reconnect, mcp.resources, mcp.status |
| `computer` | 本机桌面控制 | computer_click, computer_inspect, computer_key, computer_move, computer_screenshot, computer_scroll, computer_sources, computer_start, computer_state, computer_stop, computer_type | — | — |
| `browser` | 内置自动化浏览器 | browser_click, browser_inspect, browser_navigate, browser_press, browser_screenshot, browser_scroll, browser_select, browser_tabs, browser_type, browser_upload, browser_wait | browser-diagnose | — |
| `schedule` | Bot 独立定时任务 | — | — | schedule.cancel, schedule.delete, schedule.list, schedule.run, schedule.runs, schedule.save |
| `sessions-rpc` | Bot 会话 RPC 服务 | — | — | model.set, model.setEffort, session.abort, session.archive, session.compact, session.create, session.delete, session.export, session.followUp, session.fork, session.get, session.list, session.prompt, session.rename, session.rewind, session.search, session.steer, session.subscribe, session.unsubscribe, usage.summary |
| `commands-rpc` | Bot 斜杠命令 RPC 服务 | — | clear, compact, doctor, find-plugin, mcp, skills | command.list, command.run |
| `ui-rpc` | Bot 交互审批 RPC 服务 | — | — | ui.pending, ui.respond, ui.sandboxUrl |
| `diagnostics` | Bot 诊断服务 | — | — | diagnostics.export, diagnostics.logs |
| `llm-rpc` | Bot 直连模型补全服务 | — | — | llm.complete |
| `provider-admin` | 共享模型服务商管理接口 | — | — | provider.check, provider.configs, provider.delete, provider.discover, provider.save |
| `config-rpc` | Bot 配置热重载接口 | — | — | config.reload |
| `diagram-viewer` | Mermaid & PlantUML 图表渲染 | — | — | — |
| `web-preview` | Web 浏览器预览 | — | preview | webPreview.detectProject |

凭据可用时还可注册 `secret-store`，本次未实例化。

## 切换期间始终保留的注册名

两套 Host 共有 **22 个**常驻 RPC，覆盖握手、宿主、市场、插件管理和工作区信任。

`initialize`、`host.info`、`host.ping`、`plugin.clearClientError`、`plugin.clientBundle`、`plugin.configure`、`plugin.disable`、`plugin.enable`、`plugin.install`、`plugin.list`、`plugin.market.addSource`、`plugin.market.install`、`plugin.market.list`、`plugin.market.removeSource`、`plugin.market.selectSource`、`plugin.reload`、`plugin.remove`、`plugin.reportClientError`、`plugin.setScope`、`plugin.update`、`workspace.trust.list`、`workspace.trust.set`。

Bot 另有 **11 个**工具总线注册名一直保留，由 [Bot 入口](../../packages/bot/src/index.ts#L45)直接接入 Google Workspace 和 GitHub。

`github_comment_issue`、`github_create_issue`、`github_get_issue_or_pr`、`github_list_issues`、`github_list_repos`、`gmail_create_draft`、`gmail_read_message`、`gmail_search_messages`、`google_calendar_list_events`、`google_drive_read_file`、`google_drive_search_files`。

Bot 还保留以下 **73 个** `bot.*` RPC。它们都归固定的 `bot-mode` 管理。单独关闭连接器配置与卸载对应实现是两件事。

| 组 | 数量 | RPC |
|---|---:|---|
| activity | 1 | `bot.activity.getTrace` |
| approvals | 2 | `bot.approvals.clearHistory`、`bot.approvals.resolve` |
| computer | 7 | `bot.computer.boxAction`、`bot.computer.executionNode.save`、`bot.computer.executionNode.test`、`bot.computer.getSnapshot`、`bot.computer.handoff`、`bot.computer.localPermission.set`、`bot.computer.localSandbox.set` |
| configure | 1 | `bot.configure` |
| connector | 21 | `bot.connector.githubAutoConnect`、`bot.connector.githubDeviceFlowPoll`、`bot.connector.githubOAuthConfigClear`、`bot.connector.githubOAuthConfigSave`、`bot.connector.githubOAuthConnect`、`bot.connector.githubOAuthDisconnect`、`bot.connector.githubOAuthStatus`、`bot.connector.googleOAuthConfigClear`、`bot.connector.googleOAuthConfigSave`、`bot.connector.googleOAuthConnect`、`bot.connector.googleOAuthDisconnect`、`bot.connector.googleOAuthStatus`、`bot.connector.mcpTools`、`bot.connector.oauth`、`bot.connector.oauthDisconnect`、`bot.connector.oauthSaveBearer`、`bot.connector.pluginCatalog`、`bot.connector.pluginConnect`、`bot.connector.pluginDisconnect`、`bot.connector.test`、`bot.connector.toggle` |
| data | 1 | `bot.data.reset` |
| feed | 5 | `bot.feed.create`、`bot.feed.delete`、`bot.feed.generateEdition`、`bot.feed.saveInstructions`、`bot.feed.toggleLike` |
| files | 3 | `bot.files.exportLocal`、`bot.files.read`、`bot.files.stageUpload` |
| getSnapshot | 1 | `bot.getSnapshot` |
| goals | 4 | `bot.goals.create`、`bot.goals.delete`、`bot.goals.savePrefs`、`bot.goals.update` |
| handoff | 1 | `bot.handoff.complete` |
| ideas | 4 | `bot.ideas.feedback`、`bot.ideas.launch`、`bot.ideas.refresh`、`bot.ideas.restore` |
| inbox | 1 | `bot.inbox.enable` |
| liveView | 6 | `bot.liveView.click`、`bot.liveView.execDiag`、`bot.liveView.navigate`、`bot.liveView.scroll`、`bot.liveView.snapshot`、`bot.liveView.type` |
| mcp | 2 | `bot.mcp.remove`、`bot.mcp.save` |
| memory | 2 | `bot.memory.get`、`bot.memory.save` |
| patrol | 1 | `bot.patrol.runNow` |
| server | 2 | `bot.server.action`、`bot.server.configure` |
| sideChat | 3 | `bot.sideChat.create`、`bot.sideChat.delete`、`bot.sideChat.update` |
| soul | 2 | `bot.soul.get`、`bot.soul.save` |
| spaces | 2 | `bot.spaces.create`、`bot.spaces.delete` |
| updateProfile | 1 | `bot.updateProfile` |

另有 [Bot 自有工具](../../packages/bot/src/harness/bot-tools.ts#L72)和[电脑操作工具](../../packages/bot/src/harness/bot-computer-native-tools.ts#L31)按状态提供，在上述总线数量之外。

- 任务与生活助手覆盖 `bot_sense_apps`、`bot_stage_outbound_approval`、`bot_manage_schedule`、`bot_manage_goal`、`bot_manage_space`、`bot_publish_briefing`、`bot_propose_idea`、`bot_remember_preference`、`bot_watch_process`、`bot_present_file`。
- 电脑操作覆盖 `bot_request_takeover`、`copy_to_box`、`copy_from_box`、`box_screenshot`、`computer_use`、`local_machine_exec`、`local_machine_read`。

## 桌面壳固定绑定的 54 个命令

下列名称按 Rust 调用分发表的实际顺序排列。上层视图可以换，切换千机插件不会撤销这些原生绑定。此表不包括随应用启动的托盘和窗口事件。

| 功能 | 数量 | 命令 |
|---|---:|---|
| [更新、退出和运行状态](../../src-tauri/src/lib.rs#L357) | 6 | `desktop_update_check`、`desktop_update_download`、`desktop_update_install`、`quit_app`、`set_streaming_guard`、`log_frontend_error` |
| [快速会话](../../src-tauri/src/lib.rs#L363) | 1 | `quick_chat_dir` |
| [项目](../../src-tauri/src/lib.rs#L364) | 4 | `list_projects_cmd`、`register_project_cmd`、`save_project_cmd`、`remove_local_project_cmd` |
| [设置](../../src-tauri/src/lib.rs#L368) | 2 | `get_settings`、`set_settings` |
| [附件](../../src-tauri/src/lib.rs#L370) | 1 | `read_attachment` |
| [Git 工作区和变更](../../src-tauri/src/lib.rs#L371) | 7 | `git_snapshot`、`git_repository_root`、`git_restore_files`、`git_stage_files`、`git_unstage_files`、`git_apply_patch`、`git_last_turn_snapshot` |
| [分支与审查](../../src-tauri/src/lib.rs#L378) | 6 | `git_list_branches`、`git_checkout_branch`、`git_compare`、`git_review_snapshot`、`git_list_commits`、`git_commit_snapshot` |
| [提交与推送](../../src-tauri/src/lib.rs#L384) | 4 | `git_default_branch`、`git_commit`、`git_push`、`git_commit_message_prompt` |
| [资源](../../src-tauri/src/lib.rs#L388) | 1 | `list_resources` |
| [工作区文件](../../src-tauri/src/lib.rs#L389) | 5 | `list_workspace_dir`、`search_workspace_files`、`cancel_workspace_search`、`read_workspace_file`、`write_workspace_file` |
| [打开文件、编辑器或外部终端](../../src-tauri/src/lib.rs#L394) | 8 | `open_workspace_in_file_manager`、`list_workspace_editors`、`open_workspace_in_editor`、`open_file_in_editor`、`open_file_in_default_app`、`reveal_path_in_file_manager`、`list_terminal_apps`、`open_workspace_in_terminal_app` |
| [内置终端](../../src-tauri/src/lib.rs#L402) | 5 | `terminal_shells`、`terminal_create`、`terminal_write`、`terminal_resize`、`terminal_close` |
| [Host 生命周期](../../src-tauri/src/lib.rs#L407) | 2 | `harness_endpoint`、`restart_harness_host` |
| [工作树](../../src-tauri/src/lib.rs#L409) | 2 | `list_worktrees`、`create_worktree` |

## 46 个前端核心槽位和 1 个 Bot 自定义槽位

以 [CORE_SLOT_SPECS](../../src/kernel/slots/coreSlotMap.ts#L414) 为准。按 TypeScript 语法树检索两套插件目录里的 `ctx.slots.register`，对照 `SlotRoot`、`SlotHost`、`renderSlot`、`renderSlotChain` 的渲染位置。表中链接指向静态调用点，同一处调用可能受配置控制或循环执行。`single` 选择一个实现，`list` 组合多项，`keyed` 按键选取，`chain` 按条件依次选择。

| 槽位 | 类型 | 内置插件注册位置 | 随包插件注册位置 | 渲染位置 |
|---|---|---|---|---|
| `root` | single | [index.ts:26](../../src/builtin-plugins/core-shell/index.ts#L26) | — | [App.tsx:44](../../src/App.tsx#L44) |
| `shell.menubar` | single | [index.ts:45](../../src/builtin-plugins/core-shell/index.ts#L45) | — | [CoreShellRoot.tsx:254](../../src/builtin-plugins/core-shell/CoreShellRoot.tsx#L254) |
| `shell.sidebar` | single | [index.ts:47](../../src/builtin-plugins/core-sidebar/index.ts#L47) | — | [CoreShellRoot.tsx:286](../../src/builtin-plugins/core-shell/CoreShellRoot.tsx#L286) |
| `shell.topbar` | single | [index.ts:56](../../src/builtin-plugins/core-shell/index.ts#L56) | — | [CoreShellRoot.tsx:310](../../src/builtin-plugins/core-shell/CoreShellRoot.tsx#L310) |
| `shell.stage` | chain | [index.ts:95](../../src/builtin-plugins/core-conversation/index.ts#L95), [index.ts:30](../../src/builtin-plugins/core-home/index.ts#L30), [index.ts:35](../../src/builtin-plugins/core-hubs/index.ts#L35) | — | [CoreShellRoot.tsx:318](../../src/builtin-plugins/core-shell/CoreShellRoot.tsx#L318) |
| `shell.workbench.right` | single | [CoreWorkbenchPlugin.tsx:35](../../src/builtin-plugins/core-workbench/CoreWorkbenchPlugin.tsx#L35) | — | [CoreShellRoot.tsx:343](../../src/builtin-plugins/core-shell/CoreShellRoot.tsx#L343) |
| `shell.workbench.bottom` | single | [CoreWorkbenchPlugin.tsx:101](../../src/builtin-plugins/core-workbench/CoreWorkbenchPlugin.tsx#L101) | — | [CoreShellRoot.tsx:328](../../src/builtin-plugins/core-shell/CoreShellRoot.tsx#L328) |
| `shell.statusbar` | list | — | [client.tsx:248](../../plugins/observability/client.tsx#L248) | [CoreShellModeSwitch.tsx:140](../../src/builtin-plugins/core-shell/CoreShellModeSwitch.tsx#L140), [CoreShellModeSwitch.tsx:143](../../src/builtin-plugins/core-shell/CoreShellModeSwitch.tsx#L143) |
| `shell.overlays` | list | — | [client.tsx:185](../../plugins/smart-rewind/client.tsx#L185) | [CoreShellModeSwitch.tsx:183](../../src/builtin-plugins/core-shell/CoreShellModeSwitch.tsx#L183) |
| `shell.modals` | list | [CoreSettingsPlugin.tsx:49](../../src/builtin-plugins/core-settings/CoreSettingsPlugin.tsx#L49), [index.ts:75](../../src/builtin-plugins/swarm/index.ts#L75) | — | [CoreShellModeSwitch.tsx:186](../../src/builtin-plugins/core-shell/CoreShellModeSwitch.tsx#L186) |
| `sidebar.header` | single | [index.ts:63](../../src/builtin-plugins/core-sidebar/index.ts#L63) | — | [CoreSidebarPlugin.tsx:85](../../src/builtin-plugins/core-sidebar/CoreSidebarPlugin.tsx#L85) |
| `sidebar.nav` | list | [index.ts:71](../../src/builtin-plugins/core-sidebar/index.ts#L71) | — | [CoreSidebarPlugin.tsx:91](../../src/builtin-plugins/core-sidebar/CoreSidebarPlugin.tsx#L91) |
| `sidebar.threads` | single | [index.ts:79](../../src/builtin-plugins/core-sidebar/index.ts#L79) | — | [CoreSidebarPlugin.tsx:98](../../src/builtin-plugins/core-sidebar/CoreSidebarPlugin.tsx#L98) |
| `sidebar.sessionRow` | chain | [index.ts:87](../../src/builtin-plugins/core-sidebar/index.ts#L87) | — | [CoreSidebarThreads.tsx:142](../../src/builtin-plugins/core-sidebar/CoreSidebarThreads.tsx#L142) |
| `sidebar.sections` | list | — | — | [CoreSidebarPlugin.tsx:105](../../src/builtin-plugins/core-sidebar/CoreSidebarPlugin.tsx#L105) |
| `sidebar.footer` | single | [index.ts:96](../../src/builtin-plugins/core-sidebar/index.ts#L96) | — | [CoreSidebarPlugin.tsx:109](../../src/builtin-plugins/core-sidebar/CoreSidebarPlugin.tsx#L109) |
| `home.hero` | single | [index.ts:44](../../src/builtin-plugins/core-home/index.ts#L44) | — | [CoreHomePlugin.tsx:279](../../src/builtin-plugins/core-home/CoreHomePlugin.tsx#L279) |
| `home.quickActions` | list | — | [client.tsx:24](../../plugins/quick-prompts/client.tsx#L24) | [CoreHomePlugin.tsx:309](../../src/builtin-plugins/core-home/CoreHomePlugin.tsx#L309) |
| `home.sections` | list | — | — | [CoreHomePlugin.tsx:313](../../src/builtin-plugins/core-home/CoreHomePlugin.tsx#L313) |
| `conversation.header` | list | [index.ts:111](../../src/builtin-plugins/core-conversation/index.ts#L111) | — | [CoreConversationPlugin.tsx:128](../../src/builtin-plugins/core-conversation/CoreConversationPlugin.tsx#L128), [CoreConversationPlugin.tsx:263](../../src/builtin-plugins/core-conversation/CoreConversationPlugin.tsx#L263) |
| `conversation.transcript` | single | [index.ts:120](../../src/builtin-plugins/core-conversation/index.ts#L120) | — | [CoreConversationPlugin.tsx:135](../../src/builtin-plugins/core-conversation/CoreConversationPlugin.tsx#L135), [CoreConversationPlugin.tsx:272](../../src/builtin-plugins/core-conversation/CoreConversationPlugin.tsx#L272) |
| `conversation.turn` | chain | [index.ts:132](../../src/builtin-plugins/core-conversation/index.ts#L132) | — | [CoreConversationTranscript.tsx:371](../../src/builtin-plugins/core-conversation/CoreConversationTranscript.tsx#L371) |
| `conversation.message` | chain | [index.ts:146](../../src/builtin-plugins/core-conversation/index.ts#L146) | — | [CoreConversationTranscript.tsx:106](../../src/builtin-plugins/core-conversation/CoreConversationTranscript.tsx#L106), [CoreConversationTranscript.tsx:119](../../src/builtin-plugins/core-conversation/CoreConversationTranscript.tsx#L119) |
| `conversation.message.actions` | list | — | [client.tsx:93](../../plugins/message-actions/client.tsx#L93) | [CoreMessageItem.tsx:125](../../src/builtin-plugins/core-conversation/CoreMessageItem.tsx#L125), [CoreMessageItem.tsx:171](../../src/builtin-plugins/core-conversation/CoreMessageItem.tsx#L171), [MessageActionToolbar.tsx:138](../../src/components/message/MessageActionToolbar.tsx#L138) |
| `conversation.thinking` | chain | [index.ts:162](../../src/builtin-plugins/core-conversation/index.ts#L162) | — | [CoreMessageItem.tsx:161](../../src/builtin-plugins/core-conversation/CoreMessageItem.tsx#L161) |
| `conversation.toolCall` | keyed | [index.ts:172](../../src/builtin-plugins/core-conversation/index.ts#L172), [index.ts:180](../../src/builtin-plugins/core-conversation/index.ts#L180), [index.ts:38](../../src/builtin-plugins/intelligent-ui/index.ts#L38), [index.ts:84](../../src/builtin-plugins/swarm/index.ts#L84) | [client.tsx:196](../../plugins/permission/client.tsx#L196), [client.tsx:97](../../plugins/question/client.tsx#L97) | [ToolCall.tsx:356](../../src/components/ToolCall.tsx#L356), [CoreMessageItem.tsx:147](../../src/builtin-plugins/core-conversation/CoreMessageItem.tsx#L147) |
| `conversation.markdown.codeBlock` | keyed | [index.ts:190](../../src/builtin-plugins/core-conversation/index.ts#L190), [index.ts:39](../../src/builtin-plugins/diagram-viewer/index.ts#L39), [index.ts:67](../../src/builtin-plugins/diagram-viewer/index.ts#L67) | — | [Markdown.tsx:180](../../src/components/Markdown.tsx#L180) |
| `conversation.turnFooter` | list | [index.ts:200](../../src/builtin-plugins/core-conversation/index.ts#L200), [index.ts:93](../../src/builtin-plugins/swarm/index.ts#L93) | — | [CoreConversationTranscript.tsx:90](../../src/builtin-plugins/core-conversation/CoreConversationTranscript.tsx#L90) |
| `conversation.composerDock` | single | [index.ts:219](../../src/builtin-plugins/core-conversation/index.ts#L219) | — | [CoreConversationPlugin.tsx:172](../../src/builtin-plugins/core-conversation/CoreConversationPlugin.tsx#L172), [CoreConversationPlugin.tsx:308](../../src/builtin-plugins/core-conversation/CoreConversationPlugin.tsx#L308) |
| `conversation.approvalDialog` | chain | [index.ts:209](../../src/builtin-plugins/core-conversation/index.ts#L209) | [client.tsx:186](../../plugins/permission/client.tsx#L186), [client.tsx:87](../../plugins/question/client.tsx#L87) | [CoreConversationPlugin.tsx:163](../../src/builtin-plugins/core-conversation/CoreConversationPlugin.tsx#L163), [CoreConversationPlugin.tsx:294](../../src/builtin-plugins/core-conversation/CoreConversationPlugin.tsx#L294) |
| `composer.main` | chain | [index.ts:42](../../src/builtin-plugins/core-composer/index.ts#L42) | — | [CoreConversationHeaderAndDock.tsx:228](../../src/builtin-plugins/core-conversation/CoreConversationHeaderAndDock.tsx#L228), [CoreHomePlugin.tsx:286](../../src/builtin-plugins/core-home/CoreHomePlugin.tsx#L286) |
| `composer.banners` | list | — | [client.tsx:396](../../plugins/goal-tracker/client.tsx#L396), [client.tsx:174](../../plugins/smart-rewind/client.tsx#L174) | [CoreComposerPlugin.tsx:238](../../src/builtin-plugins/core-composer/CoreComposerPlugin.tsx#L238) |
| `composer.attachments` | single | [index.ts:58](../../src/builtin-plugins/core-composer/index.ts#L58) | — | [CoreComposerPlugin.tsx:248](../../src/builtin-plugins/core-composer/CoreComposerPlugin.tsx#L248) |
| `composer.input` | single | [index.ts:66](../../src/builtin-plugins/core-composer/index.ts#L66) | — | [CoreComposerPlugin.tsx:259](../../src/builtin-plugins/core-composer/CoreComposerPlugin.tsx#L259) |
| `composer.toolbar` | list | [index.ts:74](../../src/builtin-plugins/core-composer/index.ts#L74) | — | [CoreComposerPlugin.tsx:271](../../src/builtin-plugins/core-composer/CoreComposerPlugin.tsx#L271) |
| `composer.status` | list | [index.ts:82](../../src/builtin-plugins/core-composer/index.ts#L82) | [client.tsx:66](../../plugins/session-usage/client.tsx#L66), [client.tsx:75](../../plugins/session-usage/client.tsx#L75) | [CoreComposerPlugin.tsx:319](../../src/builtin-plugins/core-composer/CoreComposerPlugin.tsx#L319), [CoreComposerPlugin.tsx:323](../../src/builtin-plugins/core-composer/CoreComposerPlugin.tsx#L323) |
| `workbench.topbarControls` | list | [index.ts:23](../../src/builtin-plugins/code-review/index.ts#L23), [CoreWorkbenchPlugin.tsx:118](../../src/builtin-plugins/core-workbench/CoreWorkbenchPlugin.tsx#L118), [CoreWorkbenchPlugin.tsx:123](../../src/builtin-plugins/core-workbench/CoreWorkbenchPlugin.tsx#L123), [index.ts:24](../../src/builtin-plugins/side-chat/index.ts#L24), [index.ts:23](../../src/builtin-plugins/web-preview/index.ts#L23) | — | [CoreShellMenubar.tsx:410](../../src/builtin-plugins/core-shell/CoreShellMenubar.tsx#L410), [CoreTopbarControls.tsx:181](../../src/builtin-plugins/core-workbench/CoreTopbarControls.tsx#L181) |
| `workbench.tilingGrid` | single | [CoreWorkbenchPlugin.tsx:46](../../src/builtin-plugins/core-workbench/CoreWorkbenchPlugin.tsx#L46) | — | [CoreWorkbenchRight.tsx:255](../../src/builtin-plugins/core-workbench/CoreWorkbenchRight.tsx#L255) |
| `workbench.panes` | keyed | [index.ts:16](../../src/builtin-plugins/code-review/index.ts#L16), [CoreWorkbenchPlugin.tsx:56](../../src/builtin-plugins/core-workbench/CoreWorkbenchPlugin.tsx#L56), [CoreWorkbenchPlugin.tsx:66](../../src/builtin-plugins/core-workbench/CoreWorkbenchPlugin.tsx#L66), [index.ts:31](../../src/builtin-plugins/intelligent-ui/index.ts#L31), [index.ts:17](../../src/builtin-plugins/side-chat/index.ts#L17), [index.ts:57](../../src/builtin-plugins/swarm/index.ts#L57), [index.ts:16](../../src/builtin-plugins/web-preview/index.ts#L16) | [client.tsx:255](../../plugins/observability/client.tsx#L255) | [CoreWorkbenchTilingGrid.tsx:390](../../src/builtin-plugins/core-workbench/CoreWorkbenchTilingGrid.tsx#L390) |
| `workbench.fileViewer` | keyed | [index.ts:56](../../src/builtin-plugins/diagram-viewer/index.ts#L56), [index.ts:87](../../src/builtin-plugins/diagram-viewer/index.ts#L87) | [client.tsx:137](../../plugins/diagram-viewer/client.tsx#L137) | [CodeEditorTab.tsx:179](../../src/components/workbench/CodeEditorTab.tsx#L179) |
| `workbench.inspector.sections` | list | [CoreWorkbenchPlugin.tsx:74](../../src/builtin-plugins/core-workbench/CoreWorkbenchPlugin.tsx#L74), [CoreWorkbenchPlugin.tsx:79](../../src/builtin-plugins/core-workbench/CoreWorkbenchPlugin.tsx#L79), [CoreWorkbenchPlugin.tsx:84](../../src/builtin-plugins/core-workbench/CoreWorkbenchPlugin.tsx#L84), [CoreWorkbenchPlugin.tsx:89](../../src/builtin-plugins/core-workbench/CoreWorkbenchPlugin.tsx#L89), [CoreWorkbenchPlugin.tsx:94](../../src/builtin-plugins/core-workbench/CoreWorkbenchPlugin.tsx#L94), [index.ts:48](../../src/builtin-plugins/swarm/index.ts#L48) | — | [CoreWorkbenchRight.tsx:194](../../src/builtin-plugins/core-workbench/CoreWorkbenchRight.tsx#L194) |
| `workbench.bottom.tabs` | keyed | [CoreWorkbenchPlugin.tsx:110](../../src/builtin-plugins/core-workbench/CoreWorkbenchPlugin.tsx#L110) | — | [CoreWorkbenchBottom.tsx:167](../../src/builtin-plugins/core-workbench/CoreWorkbenchBottom.tsx#L167), [CoreWorkbenchBottom.tsx:180](../../src/builtin-plugins/core-workbench/CoreWorkbenchBottom.tsx#L180) |
| `settings.shell` | single | [CoreSettingsPlugin.tsx:60](../../src/builtin-plugins/core-settings/CoreSettingsPlugin.tsx#L60) | — | [CoreSettingsShell.tsx:118](../../src/builtin-plugins/core-settings/CoreSettingsShell.tsx#L118) |
| `settings.pages` | keyed | [CoreSettingsPlugin.tsx:72](../../src/builtin-plugins/core-settings/CoreSettingsPlugin.tsx#L72), [CoreSettingsPlugin.tsx:81](../../src/builtin-plugins/core-settings/CoreSettingsPlugin.tsx#L81), [CoreSettingsPlugin.tsx:90](../../src/builtin-plugins/core-settings/CoreSettingsPlugin.tsx#L90), [CoreSettingsPlugin.tsx:99](../../src/builtin-plugins/core-settings/CoreSettingsPlugin.tsx#L99), [CoreSettingsPlugin.tsx:108](../../src/builtin-plugins/core-settings/CoreSettingsPlugin.tsx#L108) | — | [CoreSettingsShell.tsx:311](../../src/builtin-plugins/core-settings/CoreSettingsShell.tsx#L311) |
| `settings.sections` | list | [CoreSettingsPlugin.tsx:117](../../src/builtin-plugins/core-settings/CoreSettingsPlugin.tsx#L117), [index.ts:67](../../src/builtin-plugins/swarm/index.ts#L67) | [client.tsx:203](../../plugins/permission/client.tsx#L203) | [CoreSettingsShell.tsx:313](../../src/builtin-plugins/core-settings/CoreSettingsShell.tsx#L313) |
| `hub.pages` | keyed | [index.ts:47](../../src/builtin-plugins/core-hubs/index.ts#L47), [index.ts:56](../../src/builtin-plugins/core-hubs/index.ts#L56) | — | [CoreHubsPlugin.tsx:143](../../src/builtin-plugins/core-hubs/CoreHubsPlugin.tsx#L143), [CoreHubsPlugin.tsx:171](../../src/builtin-plugins/core-hubs/CoreHubsPlugin.tsx#L171) |
| `bot.connector.sections` | keyed | — | — | [BotConnectorDetailView.tsx:286](../../src/builtin-plugins/bot-mode/BotConnectorDetailView.tsx#L286) |
