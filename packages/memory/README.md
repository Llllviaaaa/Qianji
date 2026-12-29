# @qianji/memory

本地记忆 2.0：双层 Markdown 记忆，见 [ADR 0009](../../docs/adr/0009-feature-plugins.md) 与 [ADR 0022](../../docs/adr/0022-agent-capability-enhancements.md)。

## 双层记忆与按需索引

- **双层作用域（`scope: "user" | "project"`）**：
  - `user` 层：全局记忆 `<dataDir>/memory.md`（由 `file` 指定），注入系统提示词 `memory` 片段（`<memory>`）。
  - `project` 层：项目记忆 `<cwd>/.qianji/memory.md`，注入系统提示词 `project-memory` 片段（`<project-memory>`）。受 `isTrusted?.(cwd)` 工作区信任门禁约束，未信任工作区不注入项目记忆且拒绝 `scope: "project"` 工具操作。
- **渐进式目录索引**：内容不超过 `inlineMaxChars`（默认 `4000`）时全文内联；超出时自动切换为目录模式（`<memory mode="indexed">` / `<project-memory mode="indexed">`），仅预加载 `#`–`###` 标题、行范围、字符数与首行摘要，引导模型按需检索或切片读取。

## 工具与 RPC

- **`desktop_memory` 工具**（单文件上限 256 KB）：
  - `read`：支持全量读取，或通过 `section` 按标题读取、通过 `offset`/`limit` 按行号分页读取；
  - `search`：按 `query` 关键词检索匹配章节与行号（`read-only` 权限放行）；
  - `append`、`replace`、`upsert_section`、`clear`：写入前校验权限（`read-only` 直接拒绝），非 `full-access` 模式下生成 Unified Diff 并经 `ui.confirm` 用户确认后写入。
- **RPC 接口**（注入 `rpc` 服务时自动注册）：`memory.get`、`memory.set`、`memory.delete`、`memory.export`。

## 配置（`Config`）

`{ file, userEnabled?, projectEnabled?, inlineMaxChars?, isTrusted? }`

- `file`：全局记忆文件路径，Host 传入 `<dataDir>/memory.md`。
- `userEnabled` 和 `projectEnabled` 分别控制全局和项目记忆的提示词注入及 `desktop_memory` 工具读写。默认均开启，两者都关闭时不注册该工具。Host 在 `harness.json` 中通过 `memory.enabled` 和 `memory.projectEnabled` 配置，后者未指定时跟随前者。关闭开关后仍可在设置中手动管理记忆。
- 桌面端根据工作区信任状态决定是否注入项目记忆以及是否允许工具访问。未信任时，设置页仅允许手动查看该项目的记忆。信任工作区也允许项目配置及插件生效，请先审查来源。
- `memory.set` 可传入读取时的 `expectedContent`。文件内容变化时保存会失败，调用方应保留当前输入，重新核对。凭据检测只能识别部分格式，请勿保存敏感信息。
- `inlineMaxChars`：系统提示词内联字符上限，默认 `4000`。
- `isTrusted`：可选工作区信任检查回调 `(cwd: string) => boolean`。
