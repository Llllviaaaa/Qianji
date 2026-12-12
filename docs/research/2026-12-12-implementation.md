# 千机新增功能与插件拆分

> 本页保留第一轮的记录。后续进度见[第二轮功能和开关](2026-12-12-wave2.md)、[第三轮连接器](2026-12-12-wave3.md)和[第四轮功能中心与独立插件](2026-12-12-wave4.md)。

这是 [竞品分析](2026-12-12-competitors.md) 和 [插件审计](2026-12-12-plugins.md) 之后的开发记录。原来的 [开关清单](2026-12-12-inventory.md) 保留改动前的数据，方便对照。

**这次新增 6 个随包插件，另拆出 2 个 Bot 连接器插件。** 随包插件目录从 12 个增加到 18 个。在两套 Host 里[逐项复验的 91 条记录](2026-12-12-plugin-switches.md)中，有 84 条可以独立切换并恢复，7 条受保护。同一个插件可以同时在两个 Host 注册。

## 从哪里开始用

| 要做的事 | 入口与效果 | 插件 |
|---|---|---|
| 只看即将提交的代码 | 在代码变更面板选“已暂存”，或输入 `/review --staged`。两个入口调用同一份范围定义。还可以选全部未提交、本会话、未暂存、未跟踪、基线分支 | [code-review](../../plugins/code-review/) |
| 继续上次没做完的事 | 侧栏“任务恢复”或 `/recover`。先核对成功、失败和结果未知的工具，再只读接续。移出清单会保留原会话 | [task-recovery](../../plugins/task-recovery/) |
| 试另一个实现方案 | 在已完成的助手回复下点“从此回复分叉到新工作树”。预览当前提交和文件清单，选择是否复制未提交改动，创建后切到新会话 | [worktree-fork](../../plugins/worktree-fork/) |
| 跨文件查符号 | 例如 `/symbol references src/main.ts:8:12`。`definition` 查定义，`rename` 加新名字生成预览。应用前逐个读取源码、审批并重新核对版本 | [code-insights](../../plugins/code-insights/) |
| 指给模型看网页哪里有问题 | 在浏览器预览里打开 Agent 截图，拖选问题区域，写批注，确认后发送局部 PNG。重新截图后可对照同一地址、视口与尺寸 | [web-preview](../../src/builtin-plugins/web-preview/) |
| 跟进 PR | 工具菜单 → 打开 PR 收件箱。粘贴 GitHub PR 链接，或从最近 30 条开放 PR 中选择。可暂停跟进、重试、生成本地修复草稿 | [pr-watch](../../plugins/pr-watch/) |
| 按同一份标准复查 | 打开已有项目会话，选择侧栏“开发工作流”或 `/workflow`，填写目标和验收标准。默认模板只有审查和独立复核，另一个模板可在中间确认修改 | [workflow-runner](../../plugins/workflow-runner/) |

## 哪些行为需要人决定

- **审查**。未暂存范围包含未跟踪文件。按本会话筛选采用文件集合，同一文件内其他人的修改也可能出现。筛选或读取失败会阻止误用旧结果。二进制、过大文件等未覆盖内容会说明原因。
- **恢复**。自动接续默认关闭。打开后只考虑开启期间启动、前一进程中断、一天内、目录和模型仍一致且最后一次只读工具已成功返回的任务。仅允许 `read`、`ls`、`grep`、`find`。同一次中断最多自动接续一次，会调用模型。结果未知或可能涉及写入时，先核对再手动继续。若外部命令钩子、活动蜂群或自动目标仍可能产生副作用，会提示先处理冲突。主动停止、已结束和归档任务不进入恢复清单。
- **分叉**。对话截到选中的回复，代码从当前 HEAD 开始。勾选复制将覆盖整个仓库范围，包含暂存、未暂存和未跟踪文件，忽略文件不复制。不要勾选包含敏感文件的清单。新会话不会复制临时授权、旧检查点或自动目标。分叉失败会尝试撤销本次创建。成功后的分支和目录会保留。
- **重命名**。随包提供 TypeScript 语言服务，限定工作区内的普通 TS/JS 源码。单个文件上限 1 MiB，项目最多 4096 个文件、32 MiB。所有目标通过权限检查后依次落盘。遇到中途磁盘错误要核对已写入文件，跨文件写入没有事务回滚。
- **网页批注**。只有用户确认的截图区域作为附件发送。前后对照暂存在内存中，最多六个会话。地址、标签页或视口变化时需重新确认截图来源。
- **PR**。需要本机已登录的 GitHub CLI。显式跟进后，千机运行时每五分钟通过 GET 查询一次。提交更新后重新计算检查状态。草稿留给用户确认，不自动评论、推送或合并。此功能独立于 Bot 的 GitHub 授权。
- **工作流**。每一步新建独立子会话，复核者只接收用户的目标和标准。修改要确认，原权限规则继续生效。工具证据不够会标为未通过，重试保留已通过步骤。复核采用静态阅读，无法证明的运行结果仍需另行执行测试。每步最多 12 轮，每个流程最多 12 次尝试。可设美元估算预算，按回复用量累计，超过预算后停止后续轮次。一次请求可能超额，服务端重试也可能产生额外费用。

## 插件边界

| 开关或服务 | 关闭、替换或故障时的行为 |
|---|---|
| [bot-entry](../../plugins/bot-entry/) | 控制前台入口和 `/bot`，关闭后回到 Agent。后台分身引擎 `bot-mode` 受保护，定时任务与连接器继续运行 |
| [bot-github、bot-google-workspace](../../packages/bot/src/native-connector-plugins.ts) | 两个 Bot 插件分别控制工具、连接入口和巡检，停用保留账号与队列。重新启用可继续使用 |
| [permissions](../../packages/host/src/builtin-feature-defs.ts) | 正式 Agent 必须有有效的工具权限策略。禁止直接关闭。可用实现完整契约的插件替换，失败回退。`permission` 负责审批界面和授权记录 |
| [mcp](../../packages/host/src/commands-rpc.ts)、[checkpoints](../../plugins/smart-rewind/) | 关闭 MCP 仍能通过 `/mcp` 到设置恢复。关闭检查点仍能回退对话，不能声称已恢复代码 |
| [side-chat](../../src/components/SideChatPanel.tsx)、[swarm](../../src/builtin-plugins/swarm/) | 主聊、侧聊和蜂群走同一组对话槽。草稿、附件、权限和审批按会话隔离。侧聊默认只读。蜂群只在 Agent 提供 |
| [运行详情与槽位](../../src/components/plugins/PluginSlotDetails.tsx) | 在插件详情查看实际渲染者、作用域、失败和接管。离开原页面后标记为最近记录。Host 的 `slot_owners` 仍提供默认归属和活动插件 |

**仍由平台承担的部分**包括原生窗口、系统密钥、桌面 Git 和终端桥接，以及 Host 服务总线、协议和前端槽引擎。Bot 引擎内还有巡检协调、简报等业务。启用插件仍意味着信任插件，详见 [ADR 0017](../adr/0017-plugin-trust-model.md)。

## 如何复验

- 浏览器用例可直接运行 `npx playwright test e2e/task-recovery.spec.ts e2e/workflow.spec.ts e2e/worktree-fork.spec.ts --workers=1`。使用本机 Host、脚本模型和临时目录。浏览器中的 Tauri 接口使用测试替身。
- [恢复用例](../../tests/test-task-recovery.test.ts) 会关闭 Host、重新打开 JSONL 会话并重复接续。[工作流用例](../../tests/test-workflow-runner.test.ts) 对照实际工具调用、权限、费用和重试。[分叉用例](../../tests/test-message-worktree-fork.test.ts) 检查 Git 暂存区、同名文件内容变化与失败回滚。
- [审查](../../tests/test-code-review-scopes.test.ts)、[符号重命名](../../packages/host/test/code-insights.test.ts)、[网页批注](../../tests/test-preview-snapshot-review.test.tsx)、[PR 收件箱](../../tests/test-pr-watch.test.ts) 分别覆盖各自边界。PR 和 OAuth 使用本地测试数据。
- [随包插件](../../tests/test-bundled-feature-plugins.test.tsx)、[Bot 连接器](../../packages/host/test/bot-native-connectors.test.ts) 和 [槽位接管](../../tests/test-plugin-slot-activity.test.tsx) 检查启停、替换与回退。
- [权限策略回退](../../packages/host/test/permissions-override.test.ts) 检查旧配置、覆盖失败、拒绝和策略缺席。[命令依赖](../../packages/host/test/command-dependencies.test.ts) 区分插件关闭与没有配置连接器。
