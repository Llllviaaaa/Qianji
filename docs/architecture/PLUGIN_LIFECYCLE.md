# 千机插件从发现到停用

这份说明适用于桌面 Agent 和 Bot 两个 Host。插件开关按运行环境分别计算。一个插件可以在两边各登记一次，两个开关互不替代。各项能力的归属见[开关清单](../research/2026-12-12-wave5-switches.md)。

## 新增插件要改哪里

| 要新增的能力 | 在哪里声明 | 由谁执行 |
| --- | --- | --- |
| 工具、命令、面板、菜单、消息操作 | 在 `plugins/<id>/package.json` 写入口、目标模式和贡献点，参考[会话导出](../../plugins/session-export/package.json) | 插件的 Host 或客户端入口通过 Cordis 注册，随插件卸载释放 |
| 随包插件的市场信息 | 在同一文件写 `author`、`keywords` 和 `market`，其中 `order` 控制插件列表顺序 | [清单读取器](../../packages/host/src/plugin-manifest.ts)只接受随包来源的这些展示信息。用户和工作区插件不能借此取得内置身份 |
| 需在 Host 启动时创建的服务 | 在服务自己的 `BuiltinPluginDefinition` 指定 `targets`。共用服务可省略 | Agent 和 Bot 使用各自的服务定义。插件管理器统一解析依赖与开关 |
| 对另一个内置插件的依赖 | 优先使用 `inject` 和 `provides`。没有服务注入关系时，内置描述符或随包清单可声明 `builtinDependencies`，参考[智能回退](../../plugins/smart-rewind/package.json) | [开关预览](../../packages/host/src/plugin-dependencies.ts)解释影响范围、阻断缺少必需依赖的操作，并保留可降级的功能 |
| 临时交互 | 用 `render_ui` 表达当前轮需要的可视化或表单 | 随该轮消息展示，无需常驻插件 |

随包插件必须显式声明 `qianji.targets`。只有目标模式允许，已保存的开关才会生效。旧外部插件的默认行为保留。无目标声明的普通插件默认仅在 Agent 启用，声明连接器的插件默认仅在 Bot 启用。

界面插槽、工厂与菜单分别写入 `contributes.slots`、`contributes.factories` 和 `contributes.menus`。查询 `qianji_inspect` 的 `client_slots` 主题可以看到可用的核心插槽、业务插槽和公开业务工厂。图表预览通过 `host.diagram.block` 渲染，缺少渲染器时仍可读源码。外部插件旧接口的兼容决定见[待决事项](PENDING_DECISIONS.md)。

## 插件何时可以接管

1. [插件发现](../../packages/host/src/plugin-discovery.ts)只读取清单。受信任的工作区、用户目录和内置插件按顺序选择，受保护的内置项优先。发现损坏的 `plugins.json` 时，保留原文件并暂停外部插件。托管副本和链接目录都要匹配安装时的 ID。
2. [安装与回退](../../packages/host/src/plugin-transaction.ts)保留原目录，等待配置写入和 Host 激活成功才清理备份。更新保留停用状态。更新期间原目录变化会终止替换。卸载链接只处理链接记录。出现同名手放目录时会停止操作，避免误删或意外加载。
3. 前端每个窗口独立交接。同版本手动重新加载会创建新实例。切换工作区、停用、重载或进入安全模式后，旧实例迟到的加载、错误和清理回调不能接管新界面。网络不可用时，安全模式也能撤下外部界面。
4. Bot 在首次读取时共享一次初始化。旧巡检、旧连接、旧授权和迟到的定时任务结果需要重新确认归属。停用插件保留用户数据，重新启用不会让旧操作继续写入。

## 失败时哪些内容可以恢复

- 单个插件安装失败时，千机会尝试恢复原目录、对应配置和运行状态，然后重新同步 Host。批量更新逐个生效。已经成功的更新会保留。
- 如果目录已经被其他程序替换、被系统锁定或相关配置另有修改，会停止覆盖。按错误中的路径检查当前目录和 `.backup-*` 备份。恢复前先保留两份文件。
- 这套回退处理运行中的错误。进程被强制终止或机器断电时没有自动重放保证。更新检查需要读取现有文件，大插件可能耗时更久。链接源文件由用户维护。
- 启用外部插件意味着完全信任其代码。安全模式只影响当前窗口的外部客户端插件。进程内插件的同步死循环、已经提交给外部系统的操作都不能靠卸载撤销。参见[插件信任模型](../adr/0017-plugin-trust-model.md)。

## 如何复查

- `npm run test:plugin-switches` 在两个临时 Host 逐项切换插件，核对真实注册、运行范围和恢复结果。先执行 `npm run test:harness-host` 再执行 `npm run test:plugin-switches -- --bundled`，可用桌面打包资源复测。
- [清单测试](../../packages/host/test/bundled-plugin-manifests.test.ts)检查随包目录、市场、插槽和范围。[安装事务测试](../../packages/host/test/plugin-transactions.test.ts)与[更新测试](../../packages/host/test/plugin-update-guard.test.ts)模拟失败和并发写入。
- [客户端测试](../../tests/test-client-plugin-lifecycle.test.ts)、[双窗口测试](../../e2e/client-plugin-lifecycle.spec.ts)和[Bot 并发测试](../../packages/host/test/bot-lifecycle-races.test.ts)覆盖旧操作迟到、重载、安全模式和账号切换。
