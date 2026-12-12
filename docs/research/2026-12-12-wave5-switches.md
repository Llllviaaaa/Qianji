# 千机第五轮插件开关复验 · 2026-12-12

[新增功能与使用说明](2026-12-12-wave5.md) · [改动前的对照清单](2026-12-12-inventory.md)

在独立数据目录中启动 Agent 和 Bot 两套 Host，加载生成的随包插件。每次只改一项，比较前后的活动插件、工具、命令和 RPC 名称，再恢复原先的开关。两边按各自注册记录计数，同名服务可以在两边各出现一次。

本轮共 116 条记录，其中 109 条可切换，7 条受到保护。每次恢复后的四份名称集合都与切换前一致。两个 Host 各有一个默认关闭的 `sandbox`，它们测的是先开启、再关闭。

表内列出直接或随依赖撤下的名称。横线表示注册名没有变化，前台界面、监听器、存储和权限行为仍可能改变。仅在前端拦截的斜杠命令不会出现在 Host 命令列。未在验证期间调用真实账号、推送代码或向外发送消息。

新增的 `preview-notes` 仅向客户端提供 `webPreview.review` 组件，停用时普通预览仍会显示截图。`workflow-runner` 新增模板读取、保存、删除和启动预览四个接口。Google 三项应用共用 `bot-google-workspace` 的插件开关，授权状态分别管理。

## Agent

初始加载 63 条插件记录，包含 55 个工具、29 条命令和 144 个 RPC。

| 插件 ID | 操作 | 关联停用 | 工具 | 命令 | RPC |
|---|---|---|---|---|---|
| `web-server` | 受保护 | — | — | — | — |
| `rpc-gateway` | 受保护 | — | — | — | — |
| `agent-loop` | 受保护 | — | — | — | — |
| `llm-openai-compat` | 关闭再恢复 | — | — | — | — |
| `llm-openai-responses` | 关闭再恢复 | — | — | — | — |
| `llm-anthropic` | 关闭再恢复 | — | — | — | — |
| `llm-gemini` | 关闭再恢复 | — | — | — | — |
| `pricing` | 关闭再恢复 | — | — | — | — |
| `session-jsonl` | 关闭再恢复 | — | — | — | — |
| `session-search-fts` | 关闭再恢复 | — | — | — | — |
| `tool-fs` | 关闭再恢复 | — | `diagnostics`、`edit`、`find`、`grep`、`ls`、`read`、`write` | — | — |
| `tool-bash` | 关闭再恢复 | — | `bash`、`bg_process` | — | `sandbox.generateConfig` |
| `checkpoints` | 关闭再恢复 | — | — | — | `checkpoint.diff`、`checkpoint.list`、`checkpoint.restore` |
| `providers` | 关闭再恢复 | — | — | — | `model.list`、`provider.list` |
| `permissions` | 受保护 | — | — | — | — |
| `prompt-context` | 关闭再恢复 | — | — | `init`、`skill:qianji-plugin-development`、`skill:swarm-coordinator`、`skill:swarm-monitor` | `skill.create`、`skill.delete`、`skill.list`、`skill.read`、`skill.save`、`skill.toggle` |
| `plugin-dev-tools` | 关闭再恢复 | — | `find_plugin`、`plugin_manager`、`qianji_inspect` | — | — |
| `tool-output` | 关闭再恢复 | — | — | — | — |
| `tool-guards` | 关闭再恢复 | — | — | — | — |
| `plan` | 关闭再恢复 | — | `update_plan` | `plan` | `plan.get` |
| `intelligent-ui` | 关闭再恢复 | — | `render_ui`、`update_ui` | `ui` | `intelligentUi.list` |
| `memory` | 关闭再恢复 | — | `desktop_memory` | — | `memory.delete`、`memory.export`、`memory.get`、`memory.set` |
| `subagents` | 关闭再恢复 | — | `close_agent`、`delegate_task`、`send_input`、`spawn_agent`、`wait_agent` | — | — |
| `swarm` | 关闭再恢复 | `swarm-rpc` | `post_message`、`read_board`、`swarm`、`swarm_wait` | `swarm` | `swarm.board.post`、`swarm.board.read`、`swarm.config.get`、`swarm.config.update`、`swarm.create`、`swarm.get`、`swarm.list`、`swarm.member.control`、`swarm.run.control`、`swarm.tasks.mutate`、`swarm.worktree.diff` |
| `mcp` | 关闭再恢复 | — | — | `mcp-diagnose`、`mcp-prompts`、`mcp-read`、`mcp-resources`、`mcp-status` | `mcp.getPrompt`、`mcp.prompts`、`mcp.readResource`、`mcp.reconnect`、`mcp.resources`、`mcp.status` |
| `computer` | 关闭再恢复 | — | `computer_click`、`computer_inspect`、`computer_screenshot`、`computer_scroll`、`computer_sources`、`computer_start`、`computer_state`、`computer_stop`、`computer_type` | — | — |
| `browser` | 关闭再恢复 | — | `browser_click`、`browser_inspect`、`browser_navigate`、`browser_press`、`browser_screenshot`、`browser_scroll`、`browser_select`、`browser_tabs`、`browser_type`、`browser_upload`、`browser_wait` | `browser-diagnose` | — |
| `hooks` | 关闭再恢复 | — | — | — | — |
| `sandbox` | 开启再恢复 | — | — | — | — |
| `schedule` | 关闭再恢复 | — | — | — | `schedule.cancel`、`schedule.delete`、`schedule.list`、`schedule.run`、`schedule.runs`、`schedule.save` |
| `sessions-rpc` | 关闭再恢复 | — | — | — | `model.set`、`model.setEffort`、`session.abort`、`session.archive`、`session.compact`、`session.create`、`session.delete`、`session.export`、`session.followUp`、`session.fork`、`session.get`、`session.list`、`session.prompt`、`session.rename`、`session.rewind`、`session.search`、`session.steer`、`session.subscribe`、`session.unsubscribe`、`usage.summary` |
| `commands-rpc` | 关闭再恢复 | — | — | `clear`、`compact`、`doctor`、`find-plugin`、`mcp`、`skills` | `command.list`、`command.run` |
| `ui-rpc` | 关闭再恢复 | — | — | — | `ui.pending`、`ui.respond`、`ui.sandboxUrl` |
| `diagnostics` | 关闭再恢复 | — | — | — | `diagnostics.export`、`diagnostics.logs` |
| `llm-rpc` | 关闭再恢复 | — | — | — | `llm.complete` |
| `provider-admin` | 关闭再恢复 | — | — | — | `provider.check`、`provider.configs`、`provider.delete`、`provider.discover`、`provider.save` |
| `config-rpc` | 关闭再恢复 | — | — | — | `config.reload` |
| `workbench` | 关闭再恢复 | — | `sidebar_open` | — | `workbench.open`、`workbench.previewUrl` |
| `swarm-rpc` | 关闭再恢复 | — | — | — | `swarm.board.post`、`swarm.board.read`、`swarm.config.get`、`swarm.config.update`、`swarm.create`、`swarm.get`、`swarm.list`、`swarm.member.control`、`swarm.run.control`、`swarm.tasks.mutate`、`swarm.worktree.diff` |
| `bot-entry` | 关闭再恢复 | — | — | — | — |
| `code-insights` | 关闭再恢复 | — | `code_symbol`、`symbol_rename_apply` | `symbol` | — |
| `code-review` | 关闭再恢复 | — | `code_review_diff` | `review` | `codeReview.summary` |
| `debug-trace` | 关闭再恢复 | — | — | — | `debugTrace.resolve` |
| `deep-review` | 关闭再恢复 | — | — | — | `deepReview.cancel`、`deepReview.get`、`deepReview.preview`、`deepReview.start` |
| `diagram-viewer` | 关闭再恢复 | — | — | — | — |
| `goal-tracker` | 关闭再恢复 | — | `create_goal`、`get_goal`、`update_goal` | `goal` | `goalTracker.clear`、`goalTracker.complete`、`goalTracker.edit`、`goalTracker.get`、`goalTracker.pause`、`goalTracker.resume` |
| `message-actions` | 关闭再恢复 | — | — | — | — |
| `observability` | 关闭再恢复 | — | `observability_inspect` | `logs` | `observability.ackIncidents`、`observability.exportDiagnostics`、`observability.overview`、`observability.queryLogs` |
| `permission` | 关闭再恢复 | — | `request_permission` | `permission`、`permissions` | `permissionPlugin.inspect`、`permissionPlugin.removeAlwaysRule`、`permissionPlugin.revokeSessionGrant` |
| `pr-watch` | 关闭再恢复 | — | — | — | `prWatch.action`、`prWatch.list`、`prWatch.mine`、`prWatch.requested` |
| `preview-notes` | 关闭再恢复 | — | — | — | — |
| `question` | 关闭再恢复 | — | `question` | `question` | `question.history` |
| `quick-prompts` | 关闭再恢复 | — | — | — | — |
| `session-export` | 关闭再恢复 | — | — | — | — |
| `session-import` | 关闭再恢复 | — | — | — | — |
| `session-usage` | 关闭再恢复 | — | — | `usage` | `sessionUsage.inspect` |
| `side-chat` | 关闭再恢复 | — | — | — | — |
| `smart-rewind` | 关闭再恢复 | — | — | `rewind` | `smartRewind.undoBranch` |
| `task-recovery` | 关闭再恢复 | — | — | — | `taskRecovery.dismiss`、`taskRecovery.list`、`taskRecovery.resume` |
| `web-preview` | 关闭再恢复 | — | — | `preview` | `webPreview.detectProject` |
| `workflow-runner` | 关闭再恢复 | — | — | — | `workflow.cancel`、`workflow.deleteTemplate`、`workflow.get`、`workflow.preview`、`workflow.run`、`workflow.saveTemplate`、`workflow.templates` |
| `worktree-compare` | 关闭再恢复 | — | — | — | `worktreeCompare.get` |
| `worktree-fork` | 关闭再恢复 | — | — | — | `worktreeFork.create`、`worktreeFork.preview` |

## Bot

初始加载 53 条插件记录，包含 57 个工具、16 条命令和 168 个 RPC。

| 插件 ID | 操作 | 关联停用 | 工具 | 命令 | RPC |
|---|---|---|---|---|---|
| `web-server` | 受保护 | — | — | — | — |
| `rpc-gateway` | 受保护 | — | — | — | — |
| `bot-mode` | 受保护 | — | — | — | — |
| `bot-inbox` | 关闭再恢复 | — | — | — | `bot.inbox.enable` |
| `bot-live-view` | 关闭再恢复 | — | `bot_request_takeover`、`box_screenshot`、`computer_use` | — | `bot.computer.handoff`、`bot.liveView.click`、`bot.liveView.execDiag`、`bot.liveView.navigate`、`bot.liveView.scroll`、`bot.liveView.snapshot`、`bot.liveView.type` |
| `bot-soul` | 关闭再恢复 | — | — | — | `bot.soul.get`、`bot.soul.save` |
| `bot-files` | 关闭再恢复 | — | `bot_present_file`、`copy_from_box`、`copy_to_box` | — | `bot.files.exportLocal`、`bot.files.read`、`bot.files.stageUpload` |
| `bot-patrol` | 关闭再恢复 | — | `bot_sense_apps`、`bot_watch_process` | — | `bot.patrol.runNow` |
| `bot-feed` | 关闭再恢复 | — | `bot_publish_briefing` | — | `bot.feed.create`、`bot.feed.delete`、`bot.feed.generateEdition`、`bot.feed.saveInstructions`、`bot.feed.toggleLike` |
| `bot-ideas` | 关闭再恢复 | — | `bot_propose_idea` | — | `bot.ideas.feedback`、`bot.ideas.launch`、`bot.ideas.refresh`、`bot.ideas.restore` |
| `bot-goals` | 关闭再恢复 | — | `bot_manage_goal` | — | `bot.goals.create`、`bot.goals.delete`、`bot.goals.savePrefs`、`bot.goals.update` |
| `bot-spaces` | 关闭再恢复 | — | `bot_manage_space` | — | `bot.spaces.create`、`bot.spaces.delete` |
| `bot-reflection` | 关闭再恢复 | — | — | — | — |
| `bot-email` | 关闭再恢复 | — | — | — | `bot.connector.email.test` |
| `bot-ics-calendar` | 关闭再恢复 | — | — | — | `bot.connector.calendar.test` |
| `bot-meeting-notes` | 关闭再恢复 | — | — | — | `bot.connector.meeting_notes.test` |
| `bot-telegram` | 关闭再恢复 | — | — | — | `bot.connector.telegram.test` |
| `bot-feishu` | 关闭再恢复 | — | — | — | `bot.connector.feishu.test` |
| `bot-notion` | 关闭再恢复 | — | — | — | `bot.connector.notion.test` |
| `bot-slack` | 关闭再恢复 | — | — | — | `bot.connector.slack.test` |
| `bot-custom-webhook` | 关闭再恢复 | — | — | — | `bot.connector.custom_webhook.test` |
| `bot-process-sensor` | 关闭再恢复 | — | `bot_watch_process` | — | `bot.connector.processes.test` |
| `bot-github` | 关闭再恢复 | — | `github_comment_issue`、`github_create_issue`、`github_get_issue_or_pr`、`github_list_issues`、`github_list_repos` | — | `bot.connector.githubAutoConnect`、`bot.connector.githubDeviceFlowPoll`、`bot.connector.githubOAuthConfigClear`、`bot.connector.githubOAuthConfigSave`、`bot.connector.githubOAuthConnect`、`bot.connector.githubOAuthDisconnect`、`bot.connector.githubOAuthStatus` |
| `bot-google-workspace` | 关闭再恢复 | — | `gmail_create_draft`、`gmail_read_message`、`gmail_search_messages`、`google_calendar_list_events`、`google_drive_read_file`、`google_drive_search_files` | — | `bot.connector.googleOAuthConfigClear`、`bot.connector.googleOAuthConfigSave`、`bot.connector.googleOAuthConnect`、`bot.connector.googleOAuthDisconnect`、`bot.connector.googleOAuthStatus` |
| `llm-openai-compat` | 关闭再恢复 | — | — | — | — |
| `llm-openai-responses` | 关闭再恢复 | — | — | — | — |
| `llm-anthropic` | 关闭再恢复 | — | — | — | — |
| `llm-gemini` | 关闭再恢复 | — | — | — | — |
| `pricing` | 关闭再恢复 | — | — | — | — |
| `session-jsonl` | 关闭再恢复 | — | — | — | — |
| `session-search-fts` | 关闭再恢复 | — | — | — | — |
| `tool-fs` | 关闭再恢复 | — | `diagnostics`、`edit`、`find`、`grep`、`ls`、`read`、`write` | — | — |
| `tool-bash` | 关闭再恢复 | — | `bash`、`bg_process` | — | `sandbox.generateConfig` |
| `tool-output` | 关闭再恢复 | — | — | — | — |
| `tool-guards` | 关闭再恢复 | — | — | — | — |
| `sandbox` | 开启再恢复 | — | — | — | — |
| `providers` | 关闭再恢复 | — | — | — | `model.list`、`provider.list` |
| `prompt-context` | 关闭再恢复 | — | — | `init`、`skill:qianji-plugin-development` | `skill.create`、`skill.delete`、`skill.list`、`skill.read`、`skill.save`、`skill.toggle` |
| `intelligent-ui` | 关闭再恢复 | — | `render_ui`、`update_ui` | `ui` | `intelligentUi.list` |
| `memory` | 关闭再恢复 | — | `bot_remember_preference`、`desktop_memory` | — | `bot.memory.get`、`bot.memory.save`、`memory.delete`、`memory.export`、`memory.get`、`memory.set` |
| `mcp` | 关闭再恢复 | — | — | `mcp-diagnose`、`mcp-prompts`、`mcp-read`、`mcp-resources`、`mcp-status` | `mcp.getPrompt`、`mcp.prompts`、`mcp.readResource`、`mcp.reconnect`、`mcp.resources`、`mcp.status` |
| `computer` | 关闭再恢复 | — | `computer_click`、`computer_inspect`、`computer_screenshot`、`computer_scroll`、`computer_sources`、`computer_start`、`computer_state`、`computer_stop`、`computer_type` | — | — |
| `browser` | 关闭再恢复 | — | `browser_click`、`browser_inspect`、`browser_navigate`、`browser_press`、`browser_screenshot`、`browser_scroll`、`browser_select`、`browser_tabs`、`browser_type`、`browser_upload`、`browser_wait` | `browser-diagnose` | — |
| `schedule` | 关闭再恢复 | — | `bot_manage_schedule` | — | `schedule.cancel`、`schedule.delete`、`schedule.list`、`schedule.run`、`schedule.runs`、`schedule.save` |
| `sessions-rpc` | 关闭再恢复 | — | — | — | `model.set`、`model.setEffort`、`session.abort`、`session.archive`、`session.compact`、`session.create`、`session.delete`、`session.export`、`session.followUp`、`session.fork`、`session.get`、`session.list`、`session.prompt`、`session.rename`、`session.rewind`、`session.search`、`session.steer`、`session.subscribe`、`session.unsubscribe`、`usage.summary` |
| `commands-rpc` | 关闭再恢复 | — | — | `clear`、`compact`、`doctor`、`find-plugin`、`mcp`、`skills` | `command.list`、`command.run` |
| `ui-rpc` | 关闭再恢复 | — | — | — | `ui.pending`、`ui.respond`、`ui.sandboxUrl` |
| `diagnostics` | 关闭再恢复 | — | — | — | `diagnostics.export`、`diagnostics.logs` |
| `llm-rpc` | 关闭再恢复 | — | — | — | `llm.complete` |
| `provider-admin` | 关闭再恢复 | — | — | — | `provider.check`、`provider.configs`、`provider.delete`、`provider.discover`、`provider.save` |
| `config-rpc` | 关闭再恢复 | — | — | — | `config.reload` |
| `diagram-viewer` | 关闭再恢复 | — | — | — | — |
| `web-preview` | 关闭再恢复 | — | — | `preview` | `webPreview.detectProject` |
